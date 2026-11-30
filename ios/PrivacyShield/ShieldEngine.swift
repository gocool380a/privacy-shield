import FirebaseAILogic
import FirebaseRemoteConfig
import Foundation
import FoundationModels
import Observation

enum Ran { case onDevice, inCloud, localRules }

struct LedgerEntry: Identifiable {
    let id = UUID()
    let step: String
    let ran: Ran
    let detail: String
    var sentToCloud: String? = nil
}

struct ShieldOutput {
    let original: String
    let entities: [Entity]
    var redacted: String
    var vault: [String: String]
    let aiScanOnDevice: Bool
}

struct AssistOutput {
    let restored: String
    let ran: Ran
    let model: String
    let reason: String
}

enum ShieldTask: String, CaseIterable, Identifiable {
    case reply = "Draft reply", rewrite = "Rewrite", summarize = "Summarize", explain = "Explain"
    var id: String { rawValue }
    var prompt: String {
        switch self {
        case .reply: return "Draft a helpful reply to this message."
        case .rewrite: return "Rewrite the text to be clear, polite and professional."
        case .summarize: return "Summarize the text in 3-5 short bullet points."
        case .explain: return "Explain what this text means and list any action items."
        }
    }
}

struct LeakBlocked: Error { let leaks: [String] }

/// Structured output via Apple's guided generation, run by the on-device Foundation Model.
@Generable(description: "Personal or confidential values found in a text")
struct ScanResult {
    @Guide(description: "Every sensitive value, copied exactly from the text")
    var entities: [ScanEntity]
}

@Generable
struct ScanEntity {
    @Guide(description: "Exact substring copied from the text")
    var text: String
    @Guide(description: "One of PERSON, ADDRESS, ORG, LOCATION, HEALTH, ACCOUNT_ID, SECRET")
    var type: String
}

@MainActor
@Observable
final class ShieldEngine {
    var ledger: [LedgerEntry] = []
    var cloudModel = "gemini-3.5-flash-lite"
    var cloudModelHeavy = "gemini-3.5-flash"
    var routeCloudMinChars = 1200
    var aiScanEnabled = true
    private let scanChunk = 1500 // on-device context is 4096 tokens

    private let ai = FirebaseAI.firebaseAI(backend: .googleAI())

    private func log(_ step: String, _ ran: Ran, _ detail: String, sent: String? = nil) {
        ledger.insert(LedgerEntry(step: step, ran: ran, detail: detail, sentToCloud: sent), at: 0)
    }

    // MARK: Remote Config: same keys as web and Android

    func loadRemoteConfig() async {
        let rc = RemoteConfig.remoteConfig()
        let settings = RemoteConfigSettings()
        settings.minimumFetchInterval = 3600
        rc.configSettings = settings
        rc.setDefaults([
            "cloud_model": cloudModel as NSString,
            "cloud_model_heavy": cloudModelHeavy as NSString,
            "route_cloud_min_chars": NSNumber(value: routeCloudMinChars),
            "ai_scan_enabled": NSNumber(value: true),
        ])
        do {
            _ = try await rc.fetchAndActivate()
            let model = rc["cloud_model"].stringValue
            if !model.isEmpty { cloudModel = model }
            let heavyModel = rc["cloud_model_heavy"].stringValue
            if !heavyModel.isEmpty { cloudModelHeavy = heavyModel }
            let n = rc["route_cloud_min_chars"].numberValue.intValue
            if n > 0 { routeCloudMinChars = n }
            aiScanEnabled = rc["ai_scan_enabled"].boolValue
        } catch {
            // Defaults keep the app fully usable offline.
        }
    }

    // MARK: On-device availability (Apple Foundation Models)

    var onDeviceReady: Bool {
        if case .available = SystemLanguageModel.default.availability { return true }
        return false
    }

    var deviceStatusText: String {
        switch SystemLanguageModel.default.availability {
        case .available: return "Apple on-device model ready"
        case .unavailable(.deviceNotEligible): return "Device not eligible: cloud fallback"
        case .unavailable(.appleIntelligenceNotEnabled): return "Turn on Apple Intelligence for on-device AI"
        case .unavailable(.modelNotReady): return "On-device model downloading…"
        default: return "On-device AI unavailable: cloud fallback"
        }
    }

    // MARK: Step 1: shield (never leaves the device)

    func shield(_ text: String, terms: [String], aiScan: Bool, existing: [String: String]) async -> ShieldOutput {
        var found = Detectors.detect(text)
        log("Pattern scan", .localRules, "\(found.count) structured identifiers")
        for t in terms { found += Detectors.findAll(text, t, .CUSTOM, .policy) }

        var onDevice = false
        if aiScan && aiScanEnabled {
            if onDeviceReady {
                do {
                    let hits = try await scanOnDevice(text)
                    found += hits
                    onDevice = true
                    log("Contextual AI scan", .onDevice, "Apple Foundation Model found \(hits.count) names, places, health details…")
                } catch {
                    log("Contextual AI scan", .onDevice, "On-device scan failed: \(error.localizedDescription)")
                }
            } else {
                log("Contextual AI scan", .localRules, "\(deviceStatusText). Skipped: raw text is never sent to the cloud for scanning.")
            }
        }
        let entities = Detectors.merge(found)
        let t = Vault.tokenize(text, entities, existing: existing)
        log("Tokenize", .localRules, "\(entities.count) values replaced; vault stays on this device")
        return ShieldOutput(original: text, entities: entities, redacted: t.redacted, vault: t.vault, aiScanOnDevice: onDevice)
    }

    private func scanOnDevice(_ text: String) async throws -> [Entity] {
        var out: [Entity] = []
        let ns = text as NSString
        var offset = 0
        while offset < ns.length {
            let len = min(scanChunk, ns.length - offset)
            let chunk = ns.substring(with: NSRange(location: offset, length: len))
            // A fresh session per chunk: sessions keep history and we want single-turn prompts.
            let session = LanguageModelSession(model: SystemLanguageModel.default)
            let prompt = """
            Find personal or confidential information in TEXT: people's names, street addresses, \
            organizations, places tied to a person, medical details, account or record numbers, secrets. \
            Ignore placeholders like [EMAIL_1]. Copy each value exactly.
            TEXT:
            \(chunk)
            """
            let result = try await session.respond(to: prompt, generating: ScanResult.self).content
            for e in result.entities {
                let type = EntityType(rawValue: e.type.uppercased()) ?? .CUSTOM
                // Hallucination guard: keep only literal matches.
                for hit in Detectors.findAll(chunk, e.text, type, .ai) {
                    out.append(Entity(start: hit.start + offset, end: hit.end + offset, text: hit.text, type: type, source: .ai))
                }
            }
            offset += len
        }
        return out
    }

    // MARK: Step 2: hybrid assist on redacted text

    func assist(redacted: String, vault: [String: String], task: ShieldTask) async throws -> AssistOutput {
        let prompt = """
        \(task.prompt)
        The text contains privacy placeholders such as [PERSON_1]. Keep every placeholder exactly as written. Never invent real values.
        TEXT:
        \(redacted)
        """
        let leaks = Vault.leaks(prompt, vault) + Detectors.detect(redacted).map(\.text)
        if !leaks.isEmpty {
            log("Leak guard", .localRules, "Blocked request with \(leaks.count) sensitive value(s)")
            throw LeakBlocked(leaks: leaks)
        }

        let heavy = redacted.count > routeCloudMinChars || task == .explain
        let preferDevice = onDeviceReady && !heavy
        var reason = !onDeviceReady
            ? "On-device model not ready, so Firebase AI Logic routes to Gemini with redacted text only."
            : heavy ? "Long or open-ended task, so the larger Gemini model is used. Only redacted text is sent."
            : "Short task, so it runs on-device: free, fast, private."

        if preferDevice {
            do {
                let session = LanguageModelSession(model: SystemLanguageModel.default)
                let text = try await session.respond(to: prompt).content
                log("Assist: \(task.rawValue)", .onDevice, reason)
                log("Restore", .localRules, "Real values put back on this device")
                return AssistOutput(restored: Vault.rehydrate(text, vault), ran: .onDevice, model: "Apple Foundation Model", reason: reason)
            } catch {
                reason = "On-device attempt failed (\(error.localizedDescription)); fell back to Gemini with redacted text."
            }
        }

        let modelName = heavy ? cloudModelHeavy : cloudModel
        let cloud = ai.geminiLanguageModel(name: modelName)
        let session = LanguageModelSession(model: cloud)
        let text = try await session.respond(to: prompt).content
        log("Assist: \(task.rawValue)", .inCloud, reason + " Model: \(modelName).", sent: prompt)
        log("Restore", .localRules, "Real values put back on this device")
        return AssistOutput(restored: Vault.rehydrate(text, vault), ran: .inCloud, model: modelName, reason: reason)
    }
}
