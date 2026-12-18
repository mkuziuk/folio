// Install the app built in this checkout, without changing Gatekeeper or the user's library.
import AppKit
import Foundation

let files = FileManager.default

struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ text: String) { description = text }
}

func run(_ program: String, _ arguments: [String]) throws {
    let child = Process()
    child.executableURL = URL(fileURLWithPath: program)
    child.arguments = arguments
    try child.run()
    child.waitUntilExit()
    guard child.terminationStatus == 0 else { throw Failure("\(program) failed.") }
}

func verify(_ app: URL) throws -> String {
    let attributes = try files.attributesOfItem(atPath: app.path)
    let plist = try Data(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
    let info = try PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any]
    guard attributes[.type] as? FileAttributeType == .typeDirectory,
          info?["CFBundleIdentifier"] as? String == "app.folio.reader",
          info?["CFBundleExecutable"] as? String == "Folio",
          let version = info?["CFBundleShortVersionString"] as? String
    else { throw Failure("Expected a Folio app bundle at \(app.path).") }
    try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
    return version
}

// Never report success after copying a quarantined download into Applications.
// Check the new bundle only. An existing blocked copy may be replaced explicitly.
func checkLocalBuild(_ app: URL) throws {
    for path in [app.path, app.appendingPathComponent("Contents/MacOS/Folio").path] {
        if getxattr(path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW) >= 0 {
            throw Failure("macOS marked this build as quarantined. No app was installed. See the local build instructions in docs/install.md.")
        }
        guard errno == ENOATTR || errno == ENOTSUP else {
            throw Failure("Could not check the new app’s quarantine status at \(path).")
        }
    }
}

let env = ProcessInfo.processInfo.environment
let personal = files.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Folio.app")
let shared = URL(fileURLWithPath: "/Applications/Folio.app")
let userOnly = env["FOLIO_INSTALL_USER_ONLY"] == "1"

// Keep updates in the same folder. New installations prefer the visible,
// system-wide Applications folder whenever it is writable without sudo.
func destination() throws -> URL {
    if userOnly { return personal }
    let installed = [personal, shared].filter { files.fileExists(atPath: $0.path) }
    guard installed.count < 2 else {
        throw Failure("Folio is installed in both /Applications and ~/Applications. Keep one copy and retry.")
    }
    return installed.first ?? (files.isWritableFile(atPath: "/Applications") ? shared : personal)
}

func install() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    let handoff = args.count == 4 && args.first == "--handoff"
    guard args.isEmpty || args == ["--replace"] || handoff else {
        throw Failure("Usage: npm run install:mac [-- --replace]")
    }
    let root = URL(fileURLWithPath: files.currentDirectoryPath)
    let source = root.appendingPathComponent(handoff ? "Folio.app" : "release/.mac.noindex/Folio.app")
    let version = try verify(source)
    try checkLocalBuild(source)
    let target: URL
    if handoff {
        guard let pid = pid_t(args[1]), pid > 1, pid == getppid(), args[3] == version,
              let location = (userOnly ? [personal] : [personal, shared]).first(where: { $0.path == args[2] }) else {
            throw Failure("The installed application or update version has changed.")
        }
        target = location
    } else {
        target = try destination()
    }
    let applications = target.deletingLastPathComponent()
    try files.createDirectory(at: applications, withIntermediateDirectories: true)
    let existing = files.fileExists(atPath: target.path)
    if existing && args.isEmpty {
        throw Failure("Folio is already installed. To update, quit Folio and run npm run install:mac -- --replace.")
    }
    let prior = existing ? try verify(target) : nil
    if let prior = prior, prior.compare(version, options: .numeric) == .orderedDescending {
        throw Failure("Folio \(prior) is newer than \(version). Keeping the installed app.")
    }
    if handoff && (prior == nil || prior == version) {
        throw Failure("The new version must be newer than the installed app.")
    }

    // Only the verified copy is swapped in. The old bundle stays available
    // for rollback until Launch Services accepts the new one.
    let staging = applications.appendingPathComponent(".folio-install-\(UUID().uuidString)")
    try files.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: staging) }
    let copy = staging.appendingPathComponent("Folio.app")
    try run("/usr/bin/ditto", [source.path, copy.path])
    guard try verify(copy) == version else { throw Failure("The copied version changed.") }
    try checkLocalBuild(copy)
    if handoff {
        // The reader only closes after all copying and permission checks pass.
        let parent = getppid()
        guard parent > 1, String(parent) == args[1], files.changeCurrentDirectoryPath(applications.path) else {
            throw Failure("The original reader is no longer available.")
        }
        FileHandle.standardOutput.write(Data("FOLIO_READY\n".utf8))
        guard readLine() == "INSTALL" else { throw Failure("Update cancelled.") }
        let deadline = Date().addingTimeInterval(60)
        while getppid() == parent && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        guard getppid() != parent, try verify(target) == prior else {
            throw Failure("The running app did not quit or was changed during the update.")
        }
    }
    if existing {
        guard NSRunningApplication.runningApplications(withBundleIdentifier: "app.folio.reader").isEmpty else {
            throw Failure("Quit Folio before updating.")
        }
    }
    let mode = UInt32(existing ? RENAME_SWAP : RENAME_EXCL)
    guard renamex_np(copy.path, target.path, mode) == 0 else {
        throw Failure("Could not install Folio: \(String(cString: strerror(errno))).")
    }
    if handoff {
        // The isolated handoff tests never open a GUI on a developer's Mac.
        if userOnly && env["FOLIO_TEST_HIDDEN"] == "1" { return }
        unsetenv("ELECTRON_RUN_AS_NODE")
        do {
            try run("/usr/bin/open", [target.path])
        } catch {
            if renamex_np(copy.path, target.path, UInt32(RENAME_SWAP)) == 0 {
                try? run("/usr/bin/open", [target.path])
            }
            throw error
        }
    } else {
        print("Installed Folio \(version) at \(target.path)")
        print("Open \(target == personal ? "~/Applications" : "/Applications") in Finder and double-click Folio.")
    }
}

do { try install() }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
