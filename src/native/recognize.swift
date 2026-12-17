// One base64-encoded page per input line, two JSON replies. The first pass
// makes selection possible while Vision initializes its multilingual model.
import Foundation
import Vision

struct Box: Encodable {
    let x, y, w, h: CGFloat
}
struct Line: Encodable {
    let text: String
    let box: Box
}
struct Reply: Encodable {
    let preview: Bool
    let lines: [Line]
    let failed: Bool
}

func readPage(_ input: Data, level: VNRequestTextRecognitionLevel) throws -> [Line] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = level
    request.usesLanguageCorrection = level == .accurate
    if #available(macOS 13, *), level == .accurate {
        request.automaticallyDetectsLanguage = true
    }
    try VNImageRequestHandler(data: input, options: [:]).perform([request])
    return (request.results ?? []).compactMap { item -> Line? in
        guard let candidate = item.topCandidates(1).first else { return nil }
        if level == .fast && candidate.confidence < 0.45 { return nil }
        let bounds = item.boundingBox
        return Line(text: candidate.string,
            box: Box(x: bounds.minX, y: 1 - bounds.maxY, w: bounds.width, h: bounds.height))
    }
}

func send(preview: Bool, lines: [Line]?, failed: Bool = false) {
    let value = Reply(preview: preview, lines: lines ?? [], failed: failed)
    if var data = try? JSONEncoder().encode(value) {
        data.append(10)
        FileHandle.standardOutput.write(data)
    }
}

while let encoded = readLine() {
    autoreleasepool {
        guard let input = Data(base64Encoded: encoded) else {
            send(preview: false, lines: nil, failed: true)
            return
        }
        let preview = try? readPage(input, level: .fast)
        send(preview: true, lines: preview)
        let result = try? readPage(input, level: .accurate)
        send(preview: false, lines: result?.isEmpty == false ? result : preview,
             failed: result == nil && preview == nil)
    }
}
