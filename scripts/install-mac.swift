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

func verify(_ app: URL, newBuild: Bool = false) throws -> String {
    let attributes = try files.attributesOfItem(atPath: app.path)
    let plist = try Data(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
    let info = try PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any]
    guard attributes[.type] as? FileAttributeType == .typeDirectory,
          let identifier = info?["CFBundleIdentifier"] as? String,
          identifier == "app.rillo.reader" || (!newBuild && identifier == "app.folio.reader"),
          info?["CFBundleExecutable"] as? String == "Rillo",
          let version = info?["CFBundleShortVersionString"] as? String
    else { throw Failure("Expected a Rillo app bundle at \(app.path).") }
    try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
    return version
}

// Never report success after copying a quarantined download into Applications.
// Check the new bundle only. An existing blocked copy may be replaced explicitly.
func checkLocalBuild(_ app: URL) throws {
    for path in [app.path, app.appendingPathComponent("Contents/MacOS/Rillo").path] {
        if getxattr(path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW) >= 0 {
            throw Failure("macOS marked this build as quarantined. No app was installed. See the local build instructions in docs/install.md.")
        }
        guard errno == ENOATTR || errno == ENOTSUP else {
            throw Failure("Could not check the new app’s quarantine status at \(path).")
        }
    }
}

let env = ProcessInfo.processInfo.environment
let userOnly = env["RILLO_INSTALL_USER_ONLY"] == "1"
let personal = files.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
let shared = URL(fileURLWithPath: "/Applications")
// Upgrade in place so the old path, Dock shortcuts and atomic rollback still work.
let locations = (userOnly ? [personal] : [personal, shared]).map { folder in
    folder.appendingPathComponent("Rillo.app")
}

func destination() throws -> URL {
    let installed = locations.filter { files.fileExists(atPath: $0.path) }
    guard installed.count < 2 else {
        throw Failure("More than one copy of Rillo is installed. Keep one copy and retry.")
    }
    let folder = !userOnly && files.isWritableFile(atPath: shared.path) ? shared : personal
    return installed.first ?? folder.appendingPathComponent("Rillo.app")
}

// Launch Services can accept a request even if Electron exits before it
// opens the library. Wait for this launch's renderer to confirm readiness.
final class Startup: NSObject {
    var pid: pid_t?
    var version: String?
    @objc func ready(_ note: Notification) {
        pid = (note.userInfo?["pid"] as? NSNumber)?.int32Value
        version = note.userInfo?["version"] as? String
    }
}

func launch(_ target: URL, expecting version: String? = nil) throws {
    let token = UUID().uuidString
    let startup = Startup()
    let center = DistributedNotificationCenter.default()
    center.addObserver(startup, selector: #selector(Startup.ready(_:)),
                       name: Notification.Name("app.rillo.reader.ready." + token),
                       object: nil, suspensionBehavior: .deliverImmediately)
    defer { center.removeObserver(startup) }

    let config = NSWorkspace.OpenConfiguration()
    config.addsToRecentItems = false
    config.allowsRunningApplicationSubstitution = false
    config.createsNewApplicationInstance = true
    config.promptsUserIfNeeded = false
    var environment = version == nil ? [:] : ["RILLO_UPDATE_ID": token]
    if userOnly && env["RILLO_TEST_HIDDEN"] == "1" {
        let home = files.homeDirectoryForCurrentUser.path
        guard locations.contains(target), env["CFFIXED_USER_HOME"] == home, env["HOME"] == home else {
            throw Failure("Expected an isolated test installation.")
        }
        config.activates = false
        config.hides = true
        environment["HOME"] = home
        environment["CFFIXED_USER_HOME"] = home
        environment["TMPDIR"] = env["TMPDIR"]
        environment["RILLO_TEST_HIDDEN"] = "1"
        environment["RILLO_USER_DATA"] = home + "/data"
        environment["RILLO_CODEX"] = home + "/offline"
    }
    config.environment = environment
    var launched: NSRunningApplication?
    var failure: Error?
    NSWorkspace.shared.openApplication(at: target, configuration: config) { app, error in
        launched = app
        failure = error
    }
    let deadline = Date().addingTimeInterval(60)
    repeat {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        if let error = failure { throw error }
        if let app = launched {
            guard !app.isTerminated,
                  app.bundleURL?.resolvingSymlinksInPath().path == target.resolvingSymlinksInPath().path
            else { throw Failure("The updated reader closed before opening the library.") }
            // Rollback launches omit the receipt token.
            if version == nil || (startup.pid == app.processIdentifier && startup.version == version) {
                return
            }
        }
    } while Date() < deadline
    throw Failure("Timed out waiting for Rillo to open the library.")
}

func install() throws {
    let args = Array(CommandLine.arguments.dropFirst())
    let handoff = args.count == 4 && args.first == "--handoff"
    guard args.isEmpty || args == ["--replace"] || handoff else {
        throw Failure("Usage: npm run install:mac [-- --replace]")
    }
    let root = URL(fileURLWithPath: files.currentDirectoryPath)
    let source = root.appendingPathComponent(handoff ? "Rillo.app" : "release/.mac.noindex/Rillo.app")
    let version = try verify(source, newBuild: true)
    try checkLocalBuild(source)
    let target: URL
    if handoff {
        guard let pid = pid_t(args[1]), pid > 1, pid == getppid(), args[3] == version,
              root.lastPathComponent.hasPrefix("Rillo-update-"),
              let temp = env["TMPDIR"],
              root.deletingLastPathComponent().resolvingSymlinksInPath().path ==
                URL(fileURLWithPath: temp).resolvingSymlinksInPath().path,
              let location = locations.first(where: { $0.path == args[2] }) else {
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
        throw Failure("\(target.lastPathComponent) is already installed. To update, quit the reader and run npm run install:mac -- --replace.")
    }
    let prior = existing ? try verify(target) : nil
    if let prior = prior, prior.compare(version, options: .numeric) == .orderedDescending {
        throw Failure("The installed version \(prior) is newer than \(version). Keeping the installed app.")
    }
    if handoff && (prior == nil || prior == version) {
        throw Failure("The new version must be newer than the installed app.")
    }

    // Keep both apps on the destination volume until startup is confirmed.
    let staging = applications.appendingPathComponent(".rillo-install-\(UUID().uuidString)")
    try files.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    var keepBackup = false
    defer { if !keepBackup { try? files.removeItem(at: staging) } }
    let copy = staging.appendingPathComponent("Rillo.app")
    if handoff {
        // Move the private build out of the reader’s staging folder before cleanup.
        try files.moveItem(at: source, to: copy)
    } else {
        try run("/usr/bin/ditto", [source.path, copy.path])
    }
    guard try verify(copy, newBuild: true) == version else { throw Failure("The copied version changed.") }
    try checkLocalBuild(copy)
    if handoff {
        // The reader only closes after all copying and permission checks pass.
        let parent = getppid()
        guard parent > 1, String(parent) == args[1], files.changeCurrentDirectoryPath(applications.path) else {
            throw Failure("The original reader is no longer available.")
        }
        FileHandle.standardOutput.write(Data("RILLO_READY\n".utf8))
        guard readLine() == "INSTALL" else { throw Failure("Update cancelled.") }
        let deadline = Date().addingTimeInterval(60)
        while getppid() == parent && Date() < deadline { Thread.sleep(forTimeInterval: 0.1) }
        guard getppid() != parent, try verify(target) == prior else {
            throw Failure("The running app did not quit or was changed during the update.")
        }
    }
    if existing {
        guard ["app.rillo.reader", "app.folio.reader"].allSatisfy({ NSRunningApplication.runningApplications(withBundleIdentifier: $0).isEmpty }) else {
            throw Failure("Quit the reader before updating.")
        }
    }
    let mode = UInt32(existing ? RENAME_SWAP : RENAME_EXCL)
    guard renamex_np(copy.path, target.path, mode) == 0 else {
        throw Failure("Could not install Rillo: \(String(cString: strerror(errno))).")
    }
    if handoff {
        unsetenv("ELECTRON_RUN_AS_NODE")
        do {
            try launch(target, expecting: version)
        } catch {
            // Never replace a live app or discard the last known good copy
            // if another process changed the installation or rollback fails.
            keepBackup = true
            if NSRunningApplication.runningApplications(withBundleIdentifier: "app.rillo.reader").isEmpty,
               try verify(target) == version, try verify(copy) == prior,
               renamex_np(copy.path, target.path, UInt32(RENAME_SWAP)) == 0 {
                keepBackup = false
                try? launch(target)
            }
            throw error
        }
    } else {
        print("Installed Rillo \(version) at \(target.path)")
        if args == ["--replace"] {
            let profiles = files.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support")
            try run("/usr/bin/env", ["node", "scripts/import-profile.mjs", profiles.path])
        }
        print("Open \(target.lastPathComponent) in Finder.")
    }
}

do { try install() }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
