// Convert a multipage TIFF into a paged, searchable-on-demand copy. Decode
// one frame at a time and let ImageIO honor each frame's orientation.
import Foundation
import CoreGraphics
import ImageIO

func renderScan(_ input: URL, to output: URL) -> Bool {
    guard let source = CGImageSourceCreateWithURL(input as CFURL, nil) else { return false }
    let count = CGImageSourceGetCount(source)
    guard count > 0, count <= 100_000,
          let pdf = CGContext(output as CFURL, mediaBox: nil, nil) else { return false }
    defer { pdf.closePDF() }
    let options = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 8192,
        kCGImageSourceShouldCache: false
    ] as CFDictionary
    for index in 0..<count {
        let ok = autoreleasepool { () -> Bool in
            guard let page = CGImageSourceCreateThumbnailAtIndex(source, index, options) else {
                return false
            }
            // The page size is in points. Keep every available source pixel
            // in the PDF, independently of the size of the reading window.
            let scale = min(1.0, 1000.0 / CGFloat(max(page.width, page.height)))
            var bounds = CGRect(x: 0, y: 0, width: CGFloat(page.width) * scale,
                                height: CGFloat(page.height) * scale)
            pdf.beginPage(mediaBox: &bounds)
            pdf.setFillColor(gray: 1.0, alpha: 1.0)
            pdf.fill(bounds)
            pdf.draw(page, in: bounds)
            pdf.endPage()
            return true
        }
        if !ok { return false }
    }
    return true
}

let arguments = CommandLine.arguments
guard arguments.count == 3,
      renderScan(URL(fileURLWithPath: arguments[1]), to: URL(fileURLWithPath: arguments[2]))
else { exit(1) }
