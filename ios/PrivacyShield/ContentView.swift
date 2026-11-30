import SwiftUI
import UIKit

private let green = Color(red: 0.12, green: 0.36, blue: 0.29)
private let blue = Color(red: 0.18, green: 0.31, blue: 0.64)
private let sand = Color(red: 0.42, green: 0.35, blue: 0.18)

struct ContentView: View {
    @State private var engine = ShieldEngine()
    @State private var input = ""
    @State private var terms = ""
    @State private var aiScan = true
    @State private var result: ShieldOutput?
    @State private var excluded: Set<Int> = []
    @State private var vault: [String: String] = [:]
    @State private var task: ShieldTask = .reply
    @State private var answer: AssistOutput?
    @State private var busy = false
    @State private var restoreIn = ""
    @State private var alert: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Use any AI without handing it your secrets.").foregroundStyle(.secondary)
                    chip(engine.deviceStatusText, engine.onDeviceReady ? green : sand)

                    card("1  Paste anything sensitive") {
                        TextEditor(text: $input)
                            .font(.system(.footnote, design: .monospaced))
                            .frame(minHeight: 150)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(.quaternary))
                        TextField("Always protect these terms (comma-separated)", text: $terms)
                            .textFieldStyle(.roundedBorder)
                        Toggle("Contextual AI scan (on-device only)", isOn: $aiScan).font(.footnote)
                        HStack {
                            Button("Try a sample") { input = sample; terms = "Project Bluebird" }.buttonStyle(.bordered)
                            Button(busy ? "Scanning on device…" : "Shield it") { Task { await runShield() } }
                                .buttonStyle(.borderedProminent).tint(green)
                                .disabled(busy || input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        }
                    }

                    if let r = result {
                        card("2  Review what gets protected") {
                            note(r.aiScanOnDevice
                                 ? "◆ Contextual scan ran on-device with Apple's Foundation Model."
                                 : "▣ Pattern and policy rules only. Add names to the protected terms above before using a cloud model.",
                                 ok: r.aiScanOnDevice)
                            label("Detected: tap to allow or protect")
                            FlowLayout(spacing: 6) {
                                ForEach(Array(r.entities.enumerated()), id: \.offset) { i, e in
                                    Button {
                                        if excluded.contains(i) { excluded.remove(i) } else { excluded.insert(i) }
                                        retokenize()
                                    } label: {
                                        Text("\(e.text) · \(e.type.label)")
                                            .font(.caption).strikethrough(excluded.contains(i))
                                            .padding(.horizontal, 8).padding(.vertical, 4)
                                            .background(excluded.contains(i) ? Color.gray.opacity(0.1) : green.opacity(0.12), in: Capsule())
                                    }.buttonStyle(.plain)
                                }
                            }
                            label("Safe to share: all any cloud AI will ever see")
                            Text(result?.redacted ?? "")
                                .font(.system(.footnote, design: .monospaced))
                                .textSelection(.enabled)
                                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                .background(green.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                            HStack {
                                Button("Copy safe text") { UIPasteboard.general.string = result?.redacted }.buttonStyle(.bordered)
                                ShareLink(item: result?.redacted ?? "") { Text("Share to an AI app") }.buttonStyle(.bordered)
                            }
                        }

                        card("3  Ask AI safely") {
                            Picker("Task", selection: $task) {
                                ForEach(ShieldTask.allCases) { Text($0.rawValue).tag($0) }
                            }.pickerStyle(.segmented)
                            Button(busy ? "Thinking…" : "Ask AI safely") { Task { await runAssist() } }
                                .buttonStyle(.borderedProminent).tint(green).disabled(busy)
                                .frame(maxWidth: .infinity)
                            if let a = answer {
                                chip(a.ran == .onDevice ? "◆ Ran on-device · \(a.model)" : "☁ Ran in cloud · \(a.model)",
                                     a.ran == .onDevice ? green : blue)
                                Text(a.reason).font(.caption).foregroundStyle(.secondary)
                                label("Answer with real values restored on this device")
                                Text(a.restored).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                                Button("Copy answer") { UIPasteboard.general.string = a.restored }.buttonStyle(.bordered)
                            }
                        }
                    }

                    card("↺  Restore an answer from any AI") {
                        TextEditor(text: $restoreIn)
                            .font(.system(.footnote, design: .monospaced))
                            .frame(minHeight: 90)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(.quaternary))
                        if !restoreIn.isEmpty {
                            let restored = Vault.rehydrate(restoreIn, vault)
                            Text(restored).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                            Button("Copy restored") { UIPasteboard.general.string = restored }.buttonStyle(.bordered)
                        }
                    }

                    Text("Privacy ledger").font(.headline)
                    ForEach(engine.ledger) { e in
                        VStack(alignment: .leading, spacing: 4) {
                            switch e.ran {
                            case .onDevice: chip("◆ On-device", green)
                            case .inCloud: chip("☁ Cloud · redacted only", blue)
                            case .localRules: chip("▣ Local rules", sand)
                            }
                            Text(e.step).font(.subheadline.bold())
                            Text(e.detail).font(.footnote).foregroundStyle(.secondary)
                            if let sent = e.sentToCloud {
                                DisclosureGroup("Exactly what left this device") {
                                    Text(sent).font(.system(.caption2, design: .monospaced))
                                }.font(.caption)
                            }
                        }
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(.background, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding()
            }
            .background(Color(red: 0.96, green: 0.95, blue: 0.93))
            .navigationTitle("Privacy Shield")
            .task { await engine.loadRemoteConfig() }
            .alert(alert ?? "", isPresented: Binding(get: { alert != nil }, set: { if !$0 { alert = nil } })) {}
        }
    }

    private func runShield() async {
        busy = true
        defer { busy = false }
        let t = terms.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let r = await engine.shield(input, terms: t, aiScan: aiScan, existing: vault)
        result = r
        excluded = []
        vault = r.vault
        answer = nil
    }

    private func retokenize() {
        guard var r = result else { return }
        let active = r.entities.enumerated().filter { !excluded.contains($0.offset) }.map(\.element)
        let t = Vault.tokenize(r.original, active, existing: vault)
        r.redacted = t.redacted
        r.vault = t.vault
        vault = t.vault
        result = r
    }

    private func runAssist() async {
        guard let r = result else { return }
        busy = true
        defer { busy = false }
        do {
            answer = try await engine.assist(redacted: r.redacted, vault: vault, task: task)
        } catch let e as LeakBlocked {
            alert = "Leak guard blocked \(e.leaks.count) sensitive value(s)."
        } catch {
            alert = "AI request failed: \(error.localizedDescription)"
        }
    }

    // MARK: building blocks

    private func card<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            content()
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(.background, in: RoundedRectangle(cornerRadius: 14))
    }

    private func chip(_ text: String, _ color: Color) -> some View {
        Text(text).font(.caption.bold()).foregroundStyle(color)
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(color.opacity(0.12), in: Capsule())
    }

    private func note(_ text: String, ok: Bool) -> some View {
        Text(text).font(.footnote).foregroundStyle(ok ? green : sand)
            .padding(10).frame(maxWidth: .infinity, alignment: .leading)
            .background((ok ? green : sand).opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
    }

    private func label(_ text: String) -> some View {
        Text(text.uppercased()).font(.caption2).foregroundStyle(.secondary)
    }
}

/// Simple wrapping layout for entity chips.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > width, x > 0 { x = 0; y += rowH + spacing; rowH = 0 }
            x += s.width + spacing
            rowH = max(rowH, s.height)
        }
        return CGSize(width: width == .infinity ? x : width, height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x + s.width > bounds.maxX, x > bounds.minX { x = bounds.minX; y += rowH + spacing; rowH = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            rowH = max(rowH, s.height)
        }
    }
}

private let sample = """
Hi team,

Quick update on the escalation from Maria Gonzalez at Northwind Health. She called about her son Daniel's asthma medication refill, which was denied twice. Patient ID: NW-448812, DOB: 03/14/2011.

She can be reached at maria.gonzalez@gmail.com or (312) 555-0187. Her address on file is 1842 W Fulton St, Chicago, IL 60612. She paid the copay with card 4111 1111 1111 1111.

Also, the integration is still failing in staging. Ravi said to use api_key=sk-proj-7Hq2LxT9vB4mN8pR3sW6yZ1a until Project Bluebird ships.

Can someone draft a reply to Maria apologising and explaining next steps?
Thanks, Jordan
"""
