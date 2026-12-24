// bloom-listen: hears a meeting and turns it into text, on this Mac.
//
//   bloom-listen watch
//       Says which app is using the microphone, without listening itself.
//   bloom-listen listen [--locale en_US] [--no-call] [--chunks]
//       Your microphone ("you") and what other apps play ("others"), as text.
//       --chunks: sends short WAV pieces instead, for a speech service you chose.
//   bloom-listen file <path> [--who you|others] [--locale en_US] [--chunks]
//       The same, from an audio file (for tests).
//
// One JSON object per line on stdout. It stops when stdin closes, so it can't
// outlive Bloom. Audio is never written to disk.

import AVFoundation
import CoreAudio
import Foundation
import Speech

let outLock = NSLock()
func say(_ o: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: o) else { return }
    outLock.lock()
    defer { outLock.unlock() }
    FileHandle.standardOutput.write(d + Data([10]))
}
func fail(_ code: String, _ message: String) { say(["type": "error", "code": code, "message": message]) }

struct Failure: Error { let code: String, message: String }

func property(_ s: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: s, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
}
func string(_ id: AudioObjectID, _ s: AudioObjectPropertySelector) -> String {
    var a = property(s), size = UInt32(MemoryLayout<CFString?>.size)
    var v: Unmanaged<CFString>?
    guard AudioObjectGetPropertyData(id, &a, 0, nil, &size, &v) == noErr, let v else { return "" }
    return v.takeRetainedValue() as String
}
func number(_ id: AudioObjectID, _ s: AudioObjectPropertySelector) -> UInt32 {
    var a = property(s), size = UInt32(4), v = UInt32(0)
    return AudioObjectGetPropertyData(id, &a, 0, nil, &size, &v) == noErr ? v : 0
}

// ------------------------------------------------------------------- watch

/// Apps using the microphone now (not Bloom, nor the Mac's own dictation and Siri).
@available(macOS 14.4, *)
func micUsers() -> [String] {
    var a = property(kAudioHardwarePropertyProcessObjectList), size = UInt32(0)
    let sys = AudioObjectID(kAudioObjectSystemObject)
    guard AudioObjectGetPropertyDataSize(sys, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
    var ids = [AudioObjectID](repeating: 0, count: Int(size) / 4)
    guard AudioObjectGetPropertyData(sys, &a, 0, nil, &size, &ids) == noErr else { return [] }
    let ours = [getpid(), getppid()]
    let helper = { (pid: pid_t) -> Bool in
        var path = [CChar](repeating: 0, count: 4096)
        return proc_pidpath(pid, &path, 4096) > 0 && String(cString: path).hasSuffix("/bloom-listen")
    }
    return ids.filter { number($0, kAudioProcessPropertyIsRunningInput) != 0 && !ours.contains(pid_t(bitPattern: number($0, kAudioProcessPropertyPID))) && !helper(pid_t(bitPattern: number($0, kAudioProcessPropertyPID))) }
        .map { string($0, kAudioProcessPropertyBundleID) }
        .filter { id in !["com.apple.CoreSpeech", "com.apple.assistantd", "com.apple.SiriNCService", "com.apple.accessibility", "com.apple.audiomxd", "com.apple.universalaccessd", "com.apple.controlcenter", "com.bloomnotes"].contains { id.hasPrefix($0) } }
}

func watch() -> Never {
    guard #available(macOS 14.4, *) else {
        fail("unsupported", "Noticing calls needs macOS 14.4 or later.")
        exit(0)
    }
    var last: [String]?
    while true {
        let now = Array(Set(micUsers())).sorted()
        if now != last {
            say(["type": "mic", "on": !now.isEmpty, "apps": now])
            last = now
        }
        Thread.sleep(forTimeInterval: 2)
    }
}

// ------------------------------------------------------------------- hearing

/// Takes audio in whatever shape it comes and hands it on in `format`.
final class Converter {
    private let to: AVAudioFormat
    private var made: AVAudioConverter?
    init(to: AVAudioFormat) { self.to = to }
    func convert(_ b: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if b.format == to { return b }
        if made == nil || made!.inputFormat != b.format {
            made = AVAudioConverter(from: b.format, to: to)
            made?.primeMethod = .none
        }
        guard let c = made else { return nil }
        let room = AVAudioFrameCount((Double(b.frameLength) * to.sampleRate / b.format.sampleRate).rounded(.up)) + 16
        guard let out = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: room) else { return nil }
        var given = false, err: NSError?
        c.convert(to: out, error: &err) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return b
        }
        return err == nil && out.frameLength > 0 ? out : nil
    }
}

protocol Ear: AnyObject {
    func hear(_ b: AVAudioPCMBuffer)
    func finish() async
}

/// Apple's on-device speech model: nothing leaves the Mac.
@available(macOS 26.0, *)
final class LocalEar: Ear {
    private let analyzer: SpeechAnalyzer
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let converter: Converter
    private let reading: Task<Void, Never>

    init(who: String, locale: Locale) async throws {
        guard SpeechTranscriber.isAvailable else { throw Failure(code: "unsupported", message: "This Mac can't turn speech into text on its own. Pick a speech service in the Almanac instead.") }
        guard let match = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { throw Failure(code: "language", message: "On-device transcribing doesn't know \(locale.identifier) yet.") }
        let t = SpeechTranscriber(locale: match, preset: .progressiveTranscription)
        // The language model is Apple's, downloaded once by macOS if it isn't there.
        if let need = try await AssetInventory.assetInstallationRequest(supporting: [t]) {
            say(["type": "preparing"])
            try await need.downloadAndInstall()
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [t]) else { throw Failure(code: "unsupported", message: "No audio format works for transcribing.") }
        converter = Converter(to: format)
        let (stream, cont) = AsyncStream<AnalyzerInput>.makeStream()
        input = cont
        analyzer = SpeechAnalyzer(modules: [t])
        reading = Task {
            do {
                for try await r in t.results {
                    let text = String(r.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !text.isEmpty { say(["type": "text", "who": who, "final": r.isFinal, "text": text]) }
                }
            } catch { fail("speech", "Transcribing stopped: \(error.localizedDescription)") }
        }
        try await analyzer.start(inputSequence: stream)
    }
    func hear(_ b: AVAudioPCMBuffer) {
        if let c = converter.convert(b) { input.yield(AnalyzerInput(buffer: c)) }
    }
    func finish() async {
        input.finish()
        try? await analyzer.finalizeAndFinishThroughEndOfInput()
        await reading.value
    }
}

/// Short WAV pieces in memory, for a speech service you chose. Silence isn't sent.
final class ChunkEar: Ear {
    private let who: String
    private let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    private lazy var converter = Converter(to: format)
    private var pcm = Data()
    private let lock = NSLock()
    private var loud = 0
    init(who: String) { self.who = who }

    func hear(_ b: AVAudioPCMBuffer) {
        guard let c = converter.convert(b), let p = c.int16ChannelData?[0] else { return }
        let n = Int(c.frameLength)
        var sum = 0.0
        for i in 0..<n { sum += Double(p[i]) * Double(p[i]) }
        let quiet = (sum / Double(max(n, 1))).squareRoot() < 120
        lock.lock()
        defer { lock.unlock() }
        pcm.append(Data(bytes: p, count: n * 2))
        if !quiet { loud += n }
        // Cut in a pause after 12 seconds, or at 25 whatever happens.
        if (pcm.count > 12 * 32000 && quiet) || pcm.count > 25 * 32000 { send() }
    }
    private func send() {
        defer { pcm = Data(); loud = 0 }
        guard loud > 4000 else { return } // a quarter second of sound
        var w = Data()
        func le<T: FixedWidthInteger>(_ v: T) { withUnsafeBytes(of: v.littleEndian) { w.append(contentsOf: $0) } }
        w.append("RIFF".data(using: .ascii)!); le(UInt32(36 + pcm.count)); w.append("WAVEfmt ".data(using: .ascii)!)
        le(UInt32(16)); le(UInt16(1)); le(UInt16(1)); le(UInt32(16000)); le(UInt32(32000)); le(UInt16(2)); le(UInt16(16))
        w.append("data".data(using: .ascii)!); le(UInt32(pcm.count)); w.append(pcm)
        say(["type": "audio", "who": who, "wav": w.base64EncodedString()])
    }
    func finish() async { flush() }
    private func flush() { lock.lock(); send(); lock.unlock() }
}

func ear(_ who: String, _ locale: Locale, chunks: Bool) async throws -> Ear {
    if chunks { return ChunkEar(who: who) }
    guard #available(macOS 26.0, *) else { throw Failure(code: "unsupported", message: "Transcribing on your Mac needs macOS 26. On this version, pick a speech service in the Almanac.") }
    return try await LocalEar(who: who, locale: locale)
}

// ------------------------------------------------------------------- microphone

final class Mic {
    private let engine = AVAudioEngine()
    private let ear: Ear
    private var observer: NSObjectProtocol?
    init(_ e: Ear) { ear = e }
    func start() throws {
        try tap()
        // Plugging in headphones changes the input: pick it up again.
        observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
            guard let self else { return }
            self.engine.inputNode.removeTap(onBus: 0)
            do { try self.tap() } catch { fail("mic", "The microphone changed and couldn't be reopened.") }
        }
    }
    private func tap() throws {
        let node = engine.inputNode
        let f = node.outputFormat(forBus: 0)
        guard f.sampleRate > 0, f.channelCount > 0 else { throw Failure(code: "mic", message: "There's no microphone to listen with.") }
        node.installTap(onBus: 0, bufferSize: 4096, format: f) { [ear] b, _ in ear.hear(b) }
        engine.prepare()
        try engine.start()
    }
    func stop() {
        if let o = observer { NotificationCenter.default.removeObserver(o) }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

// ------------------------------------------------------------------- call audio

/// What other apps play (the people on a call), through a Core Audio tap.
@available(macOS 14.4, *)
final class Call {
    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var device = AudioObjectID(kAudioObjectUnknown)
    private var proc: AudioDeviceIOProcID?
    private let queue = DispatchQueue(label: "bloom.call")

    func start(_ ear: Ear) throws {
        func check(_ s: OSStatus, _ what: String) throws {
            if s != noErr { throw Failure(code: "call", message: "Couldn't hear the call (\(what), \(s)).") }
        }
        let d = CATapDescription(monoGlobalTapButExcludeProcesses: [])
        d.isPrivate = true
        d.muteBehavior = .unmuted
        try check(AudioHardwareCreateProcessTap(d, &tap), "tap")
        var a = property(kAudioTapPropertyFormat), size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size), desc = AudioStreamBasicDescription()
        try check(AudioObjectGetPropertyData(tap, &a, 0, nil, &size, &desc), "format")
        guard let format = AVAudioFormat(streamDescription: &desc) else { throw Failure(code: "call", message: "Couldn't hear the call (format).") }
        let spec: [String: Any] = [
            kAudioAggregateDeviceNameKey: "Bloom call audio", kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true, kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: d.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
        ]
        try check(AudioHardwareCreateAggregateDevice(spec as CFDictionary, &device), "device")
        try check(AudioDeviceCreateIOProcIDWithBlock(&proc, device, queue) { _, input, _, _, _ in
            guard let b = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: input, deallocator: nil), b.frameLength > 0 else { return }
            ear.hear(b)
        }, "listener")
        try check(AudioDeviceStart(device, proc), "start")
    }
    func stop() {
        if let p = proc {
            AudioDeviceStop(device, p)
            AudioDeviceDestroyIOProcID(device, p)
        }
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device) }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
    }
}

// ------------------------------------------------------------------- main

/// Waits for stdin to close: Bloom asked us to stop, or quit.
func untilClosed() async {
    await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
        Thread.detachNewThread {
            while !FileHandle.standardInput.availableData.isEmpty {}
            c.resume()
        }
    }
}

func listen(_ locale: Locale, call: Bool, chunks: Bool) async throws {
    guard await AVCaptureDevice.requestAccess(for: .audio) else {
        throw Failure(code: "permission", message: "Bloom isn't allowed to use the microphone. Turn it on in System Settings → Privacy & Security → Microphone.")
    }
    let mine = try await ear("you", locale, chunks: chunks)
    let mic = Mic(mine)
    try mic.start()
    var theirs: Ear?
    var stopCall: (() -> Void)?
    if call {
        if #available(macOS 14.4, *) {
            do {
                let e = try await ear("others", locale, chunks: chunks)
                let c = Call()
                do { try c.start(e) } catch { c.stop(); throw error }
                theirs = e
                stopCall = { c.stop() }
            } catch let f as Failure { say(["type": "warning", "message": "\(f.message) Only your microphone is being heard."]) }
        } else { say(["type": "warning", "message": "Hearing the other side of a call needs macOS 14.4. Only your microphone is being heard."]) }
    }
    say(["type": "ready", "call": theirs != nil])
    await untilClosed()
    mic.stop()
    stopCall?()
    await mine.finish()
    await theirs?.finish()
}

func hearFile(_ path: String, who: String, locale: Locale, chunks: Bool, realtime: Bool = false) async throws {
    let f = try AVAudioFile(forReading: URL(fileURLWithPath: path))
    let e = try await ear(who, locale, chunks: chunks)
    say(["type": "ready", "call": false])
    while f.framePosition < f.length {
        guard let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: 4096) else { break }
        try f.read(into: b)
        if b.frameLength == 0 { break }
        e.hear(b)
        // For trying it out: as fast as it would be heard in a meeting.
        if realtime { try await Task.sleep(nanoseconds: UInt64(Double(b.frameLength) / b.format.sampleRate * 1e9)) }
    }
    await e.finish()
}

@main struct Main {
    static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        func option(_ n: String) -> String? { args.firstIndex(of: n).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }
        let locale = Locale(identifier: option("--locale") ?? Locale.current.identifier)
        let chunks = args.contains("--chunks")
        do {
            switch args.first {
            case "watch":
                Task.detached { await untilClosed(); exit(0) }
                Thread.detachNewThread { watch() }
                while true { try await Task.sleep(nanoseconds: 60_000_000_000) }
            case "listen": try await listen(locale, call: !args.contains("--no-call"), chunks: chunks)
            case "file" where args.count > 1: try await hearFile(args[1], who: option("--who") ?? "you", locale: locale, chunks: chunks, realtime: args.contains("--realtime"))
            default: fail("usage", "bloom-listen watch | listen | file <path>")
            }
            say(["type": "done"])
        } catch let f as Failure { fail(f.code, f.message) } catch { fail("speech", error.localizedDescription) }
    }
}
