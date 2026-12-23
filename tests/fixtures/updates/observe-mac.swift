// Look up only the exact disposable bundle. Never activate or quit another copy.
import AppKit
import Foundation

let env = ProcessInfo.processInfo.environment
let hosted = env["RUNNER_ENVIRONMENT"] == "github-hosted" && env["GITHUB_ACTIONS"] == "true"
if CommandLine.arguments.dropFirst().elementsEqual(["--quiet"]) {
    // The calling sync fixture verifies the job and virtual hardware with disposableMac().
    // Keep this check specific to the one-job VM without relaxing the quit guard below.
    let vm = env["GITHUB_ACTIONS"] == "true" && env["RUNNER_ENVIRONMENT"] == "self-hosted" &&
        env["RILLO_RELEASE_VM"]?.hasPrefix("rillo-mac-") == true &&
        env["RUNNER_NAME"] == env["RILLO_RELEASE_VM"]
    guard hosted || vm,
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements],
                                                     kCGNullWindowID) as? [[String: Any]]
    else { exit(6) }
    // Never capture pixels, titles or contents. A system password dialog
    // remains visible even if the reader's own shelf is responsive.
    for window in windows {
        guard let owner = window[kCGWindowOwnerName as String] as? String else { continue }
        if owner.localizedCaseInsensitiveContains("SecurityAgent") ||
           owner.localizedCaseInsensitiveContains("LocalAuthentication") ||
           owner == "authorizationhost" || owner == "Keychain Access" {
            print("Unexpected system authorization dialog.")
            exit(7)
        }
    }
    exit(0)
}

let target = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()
let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "app.rillo.reader")
let matches = apps.filter { $0.bundleURL?.resolvingSymlinksInPath().path == target.path }
guard matches.count == 1, let app = matches.first, !app.isTerminated,
      let executable = Bundle(url: target)?.executableURL?.resolvingSymlinksInPath(),
      executable.lastPathComponent == "Rillo",
      executable == target.appendingPathComponent("Contents/MacOS/" + executable.lastPathComponent),
      app.executableURL?.resolvingSymlinksInPath() == executable
else { exit(2) }
guard hosted || !app.isActive else { exit(3) }
print(app.processIdentifier)
if CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "--quit" {
    guard app.terminate() else { exit(4) }
    let deadline = Date().addingTimeInterval(15)
    while !app.isTerminated && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }
    guard app.isTerminated else { exit(5) }
}
