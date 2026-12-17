// Smoke-test the actual installed bundle via Launch Services. Playwright's local
// test host has a different bundle ID and signature so it can stay out of the Dock.
import AppKit
import Foundation

// Integrated terminals can inherit this flag from their host. Launch Services
// would then run the Electron executable as Node instead of opening the reader.
unsetenv("ELECTRON_RUN_AS_NODE")

let files = FileManager.default
let bundle = files.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Folio.app")
let profile = files.temporaryDirectory.appendingPathComponent("Folio-\(UUID().uuidString)")
let identifier = "app.folio.reader"
let workspace = NSWorkspace.shared
let center = workspace.notificationCenter
var activations = 0
var changes = 0
let activation = center.addObserver(forName: NSWorkspace.didActivateApplicationNotification,
                                    object: nil, queue: .main) { notification in
    let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
    if app?.bundleIdentifier == identifier { activations += 1 }
}
let space = center.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification,
                               object: nil, queue: .main) { _ in changes += 1 }

func wait(_ seconds: TimeInterval, until done: () -> Bool) -> Bool {
    let end = Date(timeIntervalSinceNow: seconds)
    while !done() && Date() < end {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1))
    }
    return done()
}

func launch() throws -> Bool {
    guard NSRunningApplication.runningApplications(withBundleIdentifier: identifier).isEmpty,
          Bundle(url: bundle)?.bundleIdentifier == identifier,
          try Data(contentsOf: bundle.appendingPathComponent("Contents/Resources/app.asar"))
            .range(of: Data("FOLIO_TEST_HIDDEN".utf8)) != nil else {
        print("Expected an installed, closed Folio with offscreen test support.")
        return false
    }
    try files.createDirectory(at: profile, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    var instance: NSRunningApplication?
    defer {
        if instance?.isTerminated != false { try? files.removeItem(at: profile) }
    }
    let config = NSWorkspace.OpenConfiguration()
    config.activates = false
    config.hides = true
    config.addsToRecentItems = false
    config.createsNewApplicationInstance = true
    config.allowsRunningApplicationSubstitution = false
    config.promptsUserIfNeeded = false
    config.environment = [
        "FOLIO_TEST_HIDDEN": "1", "FOLIO_USER_DATA": profile.path,
        "FOLIO_CODEX": profile.appendingPathComponent("offline").path
    ]
    var finished = false
    workspace.openApplication(at: bundle, configuration: config) { app, error in
        if let message = error?.localizedDescription { print(message) }
        instance = app
        finished = true
    }
    guard wait(30, until: { finished }), let app = instance,
          app.bundleURL?.resolvingSymlinksInPath().path == bundle.resolvingSymlinksInPath().path else {
        return false
    }
    let db = profile.appendingPathComponent("Folio.sqlite3")
    let ready = wait(30) { files.fileExists(atPath: db.path) || app.isTerminated }
    if app.isTerminated {
        print("Folio exited before the launch check could finish.")
        return false
    }
    guard app.terminate(), wait(15, until: { app.isTerminated }) else { return false }
    guard ready, files.fileExists(atPath: profile.appendingPathComponent("window.json").path) else { return false }
    let query = Process()
    query.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
    query.arguments = [db.path, "SELECT json_array_length(data, '$.books') FROM library WHERE id=1"]
    let result = Pipe()
    query.standardOutput = result
    try query.run()
    query.waitUntilExit()
    let count = String(decoding: result.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        .trimmingCharacters(in: .whitespacesAndNewlines)
    print("Launch Services opened \(bundle.path). Starter books: \(count), activations: \(activations), Space changes: \(changes).")
    return query.terminationStatus == 0 && count == "10" && activations == 0
}

exit(try launch() ? 0 : 1)
