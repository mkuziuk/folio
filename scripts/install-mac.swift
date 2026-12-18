// Install the app built in this checkout, without changing Gatekeeper or the user's library.
import AppKit
import Foundation

let files = FileManager.default
let applications = files.homeDirectoryForCurrentUser.appendingPathComponent("Applications")
let target = applications.appendingPathComponent("Folio.app")
let source = URL(fileURLWithPath: files.currentDirectoryPath).appendingPathComponent("release/Folio.app")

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

func install() throws {
    let arguments = Array(CommandLine.arguments.dropFirst())
    guard arguments.isEmpty || arguments == ["--replace"] else {
        throw Failure("Usage: npm run install:mac [-- --replace]")
    }
    let version = try verify(source)
    try checkLocalBuild(source)
    try files.createDirectory(at: applications, withIntermediateDirectories: true)
    let existing = files.fileExists(atPath: target.path)
    if existing && arguments != ["--replace"] {
        throw Failure("Folio is already installed. To update, quit Folio and run npm run install:mac -- --replace.")
    }

    // Keep staging on the target volume. Only swap a fully copied and verified app into place.
    let staging = applications.appendingPathComponent(".folio-install-\(UUID().uuidString)")
    try files.createDirectory(at: staging, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: staging) }
    let copy = staging.appendingPathComponent("Folio.app")
    try run("/usr/bin/ditto", [source.path, copy.path])
    guard try verify(copy) == version else { throw Failure("The copied version changed.") }
    try checkLocalBuild(copy)
    if existing {
        let prior = try verify(target)
        guard prior.compare(version, options: .numeric) != .orderedDescending else {
            throw Failure("Folio \(prior) is newer than \(version). Keeping the installed app.")
        }
        guard NSRunningApplication.runningApplications(withBundleIdentifier: "app.folio.reader").isEmpty else {
            throw Failure("Quit Folio before updating.")
        }
    }
    let mode = UInt32(existing ? RENAME_SWAP : RENAME_EXCL)
    guard renamex_np(copy.path, target.path, mode) == 0 else {
        throw Failure("Could not install Folio: \(String(cString: strerror(errno))).")
    }
    print("Installed Folio \(version) at \(target.path)")
}

do { try install() }
catch {
    FileHandle.standardError.write(Data("\(error)\n".utf8))
    exit(1)
}
