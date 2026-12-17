import Foundation
import PDFKit

let pdf = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!
let out = URL(fileURLWithPath: CommandLine.arguments[2])
guard pdf.write(to: out, withOptions: [.userPasswordOption: "chapter", .ownerPasswordOption: "testing"]) else {
    exit(1)
}
