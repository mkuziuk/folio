import CryptoKit
import Foundation
import LocalAuthentication

// Each save is self-contained. CryptoKit exports the device key as an
// opaque block that only this Secure Enclave can restore. Neither an app
// signature nor a password-store item is needed to reopen the file.
private typealias DeviceKey = SecureEnclave.P256.KeyAgreement.PrivateKey

private struct Envelope: Codable {
    let version: Int
    let device: Data
    let sender: Data
    let sealed: Data

    // Use CryptoKit APIs available on all supported Macs, including Ventura.
    private static func derive(_ secret: SharedSecret, sender: Data) -> SymmetricKey {
        secret.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: sender,
            sharedInfo: Data("app.rillo.reader/sync-profile/v1".utf8), outputByteCount: 32)
    }

    init(_ data: Data, context: LAContext) throws {
        let recipient = try DeviceKey(authenticationContext: context)
        let ephemeral = P256.KeyAgreement.PrivateKey()
        let secret = try ephemeral.sharedSecretFromKeyAgreement(with: recipient.publicKey)
        version = 1
        device = recipient.dataRepresentation
        sender = ephemeral.publicKey.x963Representation
        let key = Self.derive(secret, sender: sender)
        guard let combined = try AES.GCM.seal(data, using: key, authenticating: device).combined
        else { throw CryptoKitError.incorrectParameterSize }
        sealed = combined
    }

    func open(context: LAContext) throws -> Data {
        guard version == 1 else { throw CryptoKitError.incorrectParameterSize }
        let recipient = try DeviceKey(dataRepresentation: device, authenticationContext: context)
        let peer = try P256.KeyAgreement.PublicKey(x963Representation: sender)
        let secret = try recipient.sharedSecretFromKeyAgreement(with: peer)
        let key = Self.derive(secret, sender: sender)
        return try AES.GCM.open(AES.GCM.SealedBox(combined: sealed), using: key, authenticating: device)
    }
}

// Use pipes only. Never put the sync key or provider credentials in process
// arguments, diagnostics or temporary files.
guard CommandLine.arguments.count == 2 else { exit(EX_USAGE) }
guard SecureEnclave.isAvailable else { exit(EX_UNAVAILABLE) }
let context = LAContext()
context.interactionNotAllowed = true
do {
    let input = try FileHandle.standardInput.readToEnd() ?? Data()
    guard !input.isEmpty, input.count <= 1024 * 1024 else { exit(EX_DATAERR) }
    let output: Data
    switch CommandLine.arguments[1] {
    case "seal":
        let envelope = try Envelope(input, context: context)
        // Confirm that the exported representation works before replacing
        // the last good connection or creating a new remote library.
        guard try envelope.open(context: context) == input else { exit(EX_DATAERR) }
        output = try JSONEncoder().encode(envelope)
    case "open":
        output = try JSONDecoder().decode(Envelope.self, from: input).open(context: context)
    default:
        exit(EX_USAGE)
    }
    try FileHandle.standardOutput.write(contentsOf: output)
} catch {
    exit(EX_DATAERR)
}
