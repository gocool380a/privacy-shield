import Foundation

/// Swift port of the shared Privacy Shield core (web/src/core, android/.../core/Shield.kt).
/// Same entity types, rules and placeholder format on every platform.
enum EntityType: String, CaseIterable, Codable {
    case PERSON, EMAIL, PHONE, ADDRESS, ORG, LOCATION, CARD, SSN, IBAN, IP, SECRET, ACCOUNT_ID, HEALTH, DATE_OF_BIRTH, CUSTOM

    var label: String { Self.labels[self] ?? rawValue }

    private static let labels: [EntityType: String] = [
        .PERSON: "Person", .EMAIL: "Email", .PHONE: "Phone", .ADDRESS: "Address", .ORG: "Organization",
        .LOCATION: "Location", .CARD: "Card number", .SSN: "Gov. ID", .IBAN: "Bank account", .IP: "IP address",
        .SECRET: "Secret / API key", .ACCOUNT_ID: "Account / record ID", .HEALTH: "Health info",
        .DATE_OF_BIRTH: "Date of birth", .CUSTOM: "Policy term",
    ]
}

enum DetectionSource: Int { case ai = 1, policy = 2, pattern = 3 }

struct Entity: Identifiable, Hashable {
    var id: Int { start }
    let start: Int  // UTF-16 offsets, matching NSString / NSRange
    let end: Int
    let text: String
    let type: EntityType
    let source: DetectionSource
}

private struct P {
    let type: EntityType
    let re: NSRegularExpression
    let group: Int
    let validate: (String) -> Bool
    init(_ type: EntityType, _ pattern: String, group: Int = 0, validate: @escaping (String) -> Bool = { _ in true }) {
        self.type = type
        self.re = try! NSRegularExpression(pattern: pattern)
        self.group = group
        self.validate = validate
    }
}

func luhn(_ s: String) -> Bool {
    let d = s.compactMap { $0.wholeNumberValue }
    guard (13...19).contains(d.count) else { return false }
    var sum = 0
    for (i, v) in d.reversed().enumerated() {
        var x = v
        if i % 2 == 1 { x *= 2; if x > 9 { x -= 9 } }
        sum += x
    }
    return sum % 10 == 0
}

func ibanValid(_ raw: String) -> Bool {
    let s = raw.replacingOccurrences(of: " ", with: "").uppercased()
    guard (15...34).contains(s.count) else { return false }
    let moved = String(s.dropFirst(4) + s.prefix(4))
    var rem = 0
    for ch in moved {
        let code = ch.isLetter ? String(Int(ch.asciiValue!) - 55) : String(ch)
        for c in code { rem = (rem * 10 + (c.wholeNumberValue ?? 0)) % 97 }
    }
    return rem == 1
}

func ipv4Valid(_ s: String) -> Bool {
    let parts = s.split(separator: ".")
    return parts.count == 4 && parts.allSatisfy { p in Int(p).map { $0 <= 255 && String($0) == p } ?? false }
}

enum Detectors {
    private static let placeholder = try! NSRegularExpression(pattern: #"^\[[A-Z_]+_\d+\]$"#)

    private static let patterns: [P] = [
        P(.SECRET, #"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----"#),
        P(.SECRET, #"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"#),
        P(.SECRET, #"\bAIza[0-9A-Za-z_\-]{35}\b"#),
        P(.SECRET, #"\bgh[pousr]_[A-Za-z0-9]{36,}\b"#),
        P(.SECRET, #"\bxox[abposr]-[A-Za-z0-9-]{10,}\b"#),
        P(.SECRET, #"\bsk-(?:proj-|ant-)?[A-Za-z0-9_\-]{20,}\b"#),
        P(.SECRET, #"\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b"#),
        P(.SECRET, #"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"#),
        P(.SECRET, #"(?i)\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[:=]\s*["']?([^\s"',;]{6,})"#, group: 1),
        P(.EMAIL, #"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"#),
        P(.IBAN, #"\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b"#, validate: ibanValid),
        P(.CARD, #"\b(?:\d[ -]?){12,18}\d\b"#, validate: luhn),
        P(.SSN, #"\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b"#),
        P(.PHONE, #"(?<![\w+])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}(?!\w)"#, validate: { s in (9...15).contains(s.filter(\.isNumber).count) }),
        P(.ADDRESS, #"\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Ct|Court|Pl|Place|Terrace|Pkwy|Hwy)\b\.?(?:,?\s+(?:Apt|Suite|Unit|#)\s*\w+)?(?:,\s*[A-Z][a-zA-Z .]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?"#),
        P(.IP, #"\b(?:\d{1,3}\.){3}\d{1,3}\b"#, validate: ipv4Valid),
        P(.DATE_OF_BIRTH, #"(?i)\b(?:DOB|D\.O\.B\.|date of birth|born(?: on)?)[:\s]+(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Z][a-z]+ \d{1,2},? \d{4})"#, group: 1),
        P(.ACCOUNT_ID, #"(?i)\b(?:account|acct|policy|member|patient|MRN|case|customer|invoice|order)(?:\s*(?:no\.?|number|#|id))?[:#\s]+([A-Z0-9][A-Z0-9-]{4,})\b"#, group: 1, validate: { s in s.contains(where: \.isNumber) }),
    ]

    static func detect(_ text: String) -> [Entity] {
        let ns = text as NSString
        var out: [Entity] = []
        for p in patterns {
            for m in p.re.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
                let r = m.range(at: p.group)
                guard r.location != NSNotFound else { continue }
                let v = ns.substring(with: r)
                let trimmed = v.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                if placeholder.firstMatch(in: trimmed, range: NSRange(location: 0, length: (trimmed as NSString).length)) != nil { continue }
                if !p.validate(v) { continue }
                out.append(Entity(start: r.location, end: r.location + r.length, text: v, type: p.type, source: .pattern))
            }
        }
        return out
    }

    static func findAll(_ text: String, _ term: String, _ type: EntityType, _ source: DetectionSource) -> [Entity] {
        let t = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.count >= 2 else { return [] }
        let q = NSRegularExpression.escapedPattern(for: t)
        let wordish = (t.first!.isLetter || t.first!.isNumber) && (t.last!.isLetter || t.last!.isNumber)
        guard let re = try? NSRegularExpression(pattern: wordish ? "\\b\(q)\\b" : q, options: .caseInsensitive) else { return [] }
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).map {
            Entity(start: $0.range.location, end: $0.range.location + $0.range.length, text: ns.substring(with: $0.range), type: type, source: source)
        }
    }

    static func merge(_ all: [Entity]) -> [Entity] {
        let sorted = all.sorted {
            if $0.source.rawValue != $1.source.rawValue { return $0.source.rawValue > $1.source.rawValue }
            if ($0.end - $0.start) != ($1.end - $1.start) { return ($0.end - $0.start) > ($1.end - $1.start) }
            return $0.start < $1.start
        }
        var kept: [Entity] = []
        for e in sorted where !kept.contains(where: { e.start < $0.end && $0.start < e.end }) { kept.append(e) }
        return kept.sorted { $0.start < $1.start }
    }
}

enum Vault {
    private static func norm(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).lowercased()
    }

    static func tokenize(_ text: String, _ entities: [Entity], existing: [String: String] = [:]) -> (redacted: String, vault: [String: String]) {
        var vault = existing
        var reverse: [String: String] = [:]
        var counters: [String: Int] = [:]
        let phRe = try! NSRegularExpression(pattern: #"^\[([A-Z_]+)_(\d+)\]$"#)
        for (ph, v) in vault {
            reverse[norm(v)] = ph
            let ns = ph as NSString
            if let m = phRe.firstMatch(in: ph, range: NSRange(location: 0, length: ns.length)) {
                let t = ns.substring(with: m.range(at: 1)); let n = Int(ns.substring(with: m.range(at: 2))) ?? 0
                counters[t] = max(counters[t] ?? 0, n)
            }
        }
        let ns = text as NSString
        var out = ""
        var cursor = 0
        for e in entities.sorted(by: { $0.start < $1.start }) where e.start >= cursor {
            out += ns.substring(with: NSRange(location: cursor, length: e.start - cursor))
            let key = norm(e.text)
            let ph: String
            if let existing = reverse[key] { ph = existing } else {
                let n = (counters[e.type.rawValue] ?? 0) + 1
                counters[e.type.rawValue] = n
                ph = "[\(e.type.rawValue)_\(n)]"
                reverse[key] = ph
                vault[ph] = e.text
            }
            out += ph
            cursor = e.end
        }
        out += ns.substring(from: cursor)
        return (out, vault)
    }

    private static let restoreRe = try! NSRegularExpression(pattern: #"\\?\[?\b([A-Z][A-Z_]*?)[_ ](\d+)\b\\?\]?"#)

    static func rehydrate(_ text: String, _ vault: [String: String]) -> String {
        let ns = text as NSString
        var out = ""
        var cursor = 0
        for m in restoreRe.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: cursor, length: m.range.location - cursor))
            let key = "[\(ns.substring(with: m.range(at: 1)))_\(ns.substring(with: m.range(at: 2)))]"
            out += vault[key] ?? ns.substring(with: m.range)
            cursor = m.range.location + m.range.length
        }
        return out + ns.substring(from: cursor)
    }

    static func leaks(_ payload: String, _ vault: [String: String]) -> [String] {
        vault.values.filter { $0.count >= 3 && payload.range(of: $0, options: .caseInsensitive) != nil }
    }
}
