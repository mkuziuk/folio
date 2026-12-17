import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let target = URL(fileURLWithPath: CommandLine.arguments[1])
let writer = CGImageDestinationCreateWithURL(target as CFURL, UTType.tiff.identifier as CFString, 3, nil)!
for i in 0..<3 {
    let width = i == 1 ? 800 : 450
    let height = i == 1 ? 450 : 800
    let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.setFillColor(red: i == 0 ? 1 : 0, green: i == 1 ? 1 : 0, blue: i == 2 ? 1 : 0, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: width, height: height))
    CGImageDestinationAddImage(writer, context.makeImage()!, nil)
}
if !CGImageDestinationFinalize(writer) { exit(1) }
