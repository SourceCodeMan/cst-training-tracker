import Foundation
import os

/// The diagnostics log: kept in memory for the screen, and in a file so it survives a restart.
/// Call from any thread; listeners are told on the main thread.
enum Diag {
    private static let maxLines = 3000
    private static let maxFile: UInt64 = 1_000_000
    private static let lock = NSLock()
    private static var lines: [String] = []
    private static let logger = Logger(subsystem: "com.rangelogix.timer", category: "timer")
    private static let stamp: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "HH:mm:ss.SSS"; return f
    }()
    static var onChange: (() -> Void)?

    private static let file: URL? = {
        guard let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = dir.appendingPathComponent("diagnostics.log")
        if let size = (try? FileManager.default.attributesOfItem(atPath: f.path))?[.size] as? UInt64, size > maxFile {
            let old = dir.appendingPathComponent("diagnostics.old.log")
            try? FileManager.default.removeItem(at: old)
            try? FileManager.default.moveItem(at: f, to: old)
        }
        if !FileManager.default.fileExists(atPath: f.path) { FileManager.default.createFile(atPath: f.path, contents: nil) }
        return f
    }()

    static func log(_ msg: String) {
        logger.info("\(msg, privacy: .public)")
        lock.lock()
        let line = "\(stamp.string(from: Date())) \(msg)"
        lines.append(line)
        if lines.count > maxLines { lines.removeFirst(lines.count - maxLines) }
        if let f = file, let h = try? FileHandle(forWritingTo: f) {
            h.seekToEndOfFile(); h.write(Data((line + "\n").utf8)); try? h.close()
        }
        lock.unlock()
        DispatchQueue.main.async { onChange?() }
    }

    static func text() -> String { lock.lock(); defer { lock.unlock() }; return lines.joined(separator: "\n") }

    static func clear() {
        lock.lock(); lines.removeAll()
        if let f = file { try? Data().write(to: f) }
        lock.unlock()
        DispatchQueue.main.async { onChange?() }
    }
}
