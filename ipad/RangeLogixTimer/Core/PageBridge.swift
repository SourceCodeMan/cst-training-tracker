import Foundation

/// Hands a string to the RangeLogix page. Exactly the same script as the Fire app's PageBridge.kt,
/// so the site needs nothing iPad-specific: it types the time into Range Entry's raw-time box and
/// fires the same input event a keyboard would, so the page's own code takes it from there (final
/// time, Save). It also raises a "rangelogix-timer" event with every shot, for the site to use later
/// (splits, shot counts). The script returns "filled", "no-field" or "no-time".
enum PageBridge {
    static let fieldId = "raw-time"

    static func script(_ u: StringUpdate, timerName: String) -> String {
        let shots = u.shots.map(fmt).joined(separator: ",")
        let splits = u.splits.map(fmt).joined(separator: ",")
        let detail = "{\"timer\":\(json(timerName)),\"string\":\(u.stringNo),\"running\":\(u.running)," +
            "\"time\":\(fmt(u.time)),\"shots\":[\(shots)],\"splits\":[\(splits)]}"
        return """
        (function(d){
          try { window.dispatchEvent(new CustomEvent('rangelogix-timer', {detail: d})); } catch (e) {}
          var el = document.getElementById('\(fieldId)');
          if (!el) return 'no-field';
          if (!(d.time > 0)) return 'no-time';
          el.value = d.time.toFixed(2);
          el.dispatchEvent(new Event('input', {bubbles: true}));
          return 'filled';
        })(\(detail))
        """
    }

    static func fmt(_ t: Double) -> String { String(format: "%.2f", locale: Locale(identifier: "en_US_POSIX"), t) }

    private static func json(_ s: String) -> String {
        var out = "\""
        for ch in s.unicodeScalars {
            switch ch {
            case "\\": out += "\\\\"
            case "\"": out += "\\\""
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\u{2028}": out += "\\u2028"
            case "\u{2029}": out += "\\u2029"
            default:
                if ch.value < 0x20 { out += String(format: "\\u%04x", ch.value) } else { out.unicodeScalars.append(ch) }
            }
        }
        return out + "\""
    }
}
