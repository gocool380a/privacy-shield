# Privacy Shield

**Use any AI without handing it your secrets.**

Privacy Shield finds names, health details, account numbers and API keys in your text **on your device** (Gemini Nano in Chrome and on Android, Apple's Foundation Model on iOS) and swaps them for placeholders like `[PERSON_1]`. Only the redacted text ever reaches a cloud model. When the answer comes back, the real values are put back in locally.

Built for **#BuildHybridAI 2026** with the **Firebase AI Logic hybrid inference SDK**. Runs as a **web app** and a **Chrome extension** (both live and tested). Android and iOS ports of the same engine are included as source.

> **Live demo: https://privacy-shield-33c64.web.app** (Chrome on desktop for on-device Gemini Nano) · Source: https://github.com/gocool380a/privacy-shield · Demo video: https://youtu.be/bcadt_iduTQ

---

## The problem

People paste customer emails, medical notes, contracts and stack traces into AI chatbots every day. Most of that text contains personal data that should never leave the organisation. Today the only choices are "ban AI" or "trust the cloud with everything".

## How it works: privacy-aware hybrid routing

```mermaid
flowchart LR
  A[Your text] --> B[Pattern rules<br/>emails, cards, keys, IDs]
  A --> C[Policy pack<br/>team terms via Firestore]
  A --> D["Contextual scan<br/>Gemini Nano / Apple FM<br/>ONLY_ON_DEVICE"]
  B & C & D --> E[Tokenize<br/>vault stays on device]
  E --> F{Smart router<br/>Remote Config thresholds}
  F -- short task --> G[PREFER_ON_DEVICE<br/>Gemini Nano]
  F -- long / complex --> H[PREFER_IN_CLOUD<br/>Gemini via Firebase AI Logic]
  G & H --> I[Leak guard + restore<br/>real values back, locally]
```

Hybrid inference is used in **two different ways on purpose**:

| Step | Inference mode | Why |
|---|---|---|
| **Detect** sensitive data | `ONLY_ON_DEVICE` | Raw text must never go to the cloud. If no local model exists, the app falls back to deterministic rules instead of the cloud. That is a privacy fallback, not a cloud fallback. |
| **Assist** (reply, rewrite, summarize, explain) | `PREFER_ON_DEVICE` or `PREFER_IN_CLOUD`, chosen per request | The text is already redacted, so the router optimises for quality, cost and latency. Short tasks stay on-device; long ones go to a bigger Gemini model. Offline means `ONLY_ON_DEVICE`. |

Every response reports its `inferenceSource`, and the **Privacy Ledger** shows each step, where it ran, and the exact bytes that left the device.

### Resilience
- **Cloud fallback with stall detection.** If the larger cloud model does not start answering, or stalls mid-answer, for `cloud_heavy_timeout_ms` (Remote Config, default 12 s), the request is retried on the lighter cloud model. The Privacy Ledger records `Request sent`, `Fallback` and the model that actually answered. Still redacted text only.
- **Clean answers.** Models are told not to invent placeholders; any invented `[TYPE_N]` that slips through is shown as a plain blank like `[name]`, never as our internal format.

### Safety rails
- **Leak guard.** Before any request that could reach the cloud, the payload is re-scanned. If any original value or structured identifier is still present, the request is blocked.
- **Hallucination guard.** Values the on-device model reports are kept only if they literally appear in the text.
- **Vault in memory only.** On the web it lives in a JS variable. In the extension it is in `chrome.storage.session` (never on disk, wiped when the browser closes). On mobile it lives in app memory.
- **Human in the loop.** Click any highlight to allow or protect it before anything is sent.

## Built to scale

| Concern | Approach |
|---|---|
| **Cost** | Detection and most short tasks run on the user's own hardware at zero marginal cost. Cloud spend grows with *heavy* requests, not with users. |
| **Control without redeploys** | **Remote Config** holds the cloud models, routing threshold, fallback timeout, scan chunk size and a kill switch, with the same keys on every client. |
| **Team rollout** | **Firestore** policy packs (`policyPacks/{code}`) give a whole team one set of terms and regexes. Rules hold *rules only*: read requires sign-in (**Anonymous Auth**), and only `policyAdmin` users can write. No user text is ever stored. |
| **Abuse protection** | **App Check enforced** on Firebase AI Logic. Hosted site: invisible reCAPTCHA Enterprise, locked to the app's own domains. Local dev and the extension: per-device debug tokens that are never baked into any build. The browser API key is restricted to the app's websites and Firebase APIs. Android/iOS code is wired for Play Integrity / App Attest. |
| **Portability** | One engine design, ported with identical rules to TypeScript, Kotlin and Swift. Placeholders from one platform restore on another. |
| **Quality** | Unit tests for detectors, tokenization, restore and routing; CI on every push. |

## Platforms

| Platform | On-device model | Cloud | Code | Status |
|---|---|---|---|---|
| Web (Chrome desktop) | Gemini Nano via Firebase AI Logic + Chrome Prompt API | Gemini | `web/` | ✅ Live: https://privacy-shield-33c64.web.app |
| Chrome extension (side panel, right-click "Shield this text", insert back into ChatGPT/Gemini/Claude/Gmail) | Gemini Nano | Gemini | `web/extension/`, `web/src/ext-main.ts` | ✅ Built and tested (load unpacked) |
| Android (share sheet + text-selection menu) | Gemini Nano via `firebase-ai-ondevice` | Gemini | `android/` | Source included, not yet verified on device |
| iOS | Apple Foundation Models (guided generation) | Gemini via `GeminiLanguageModel` | `ios/` | Source included, not yet verified on device |

## Run it

Full step-by-step instructions are in **[docs/SETUP.md](docs/SETUP.md)**. Short version:

```bash
cd web
cp .env.example .env    # fill in your Firebase web config + reCAPTCHA site key
# dev-only App Check debug token (never used in builds):
echo "VITE_APPCHECK_DEBUG_TOKEN=$(uuidgen | tr A-Z a-z)" > .env.development.local
npm install
npm test                # unit tests
npm run dev             # web app on http://localhost:5173
npm run build:ext       # Chrome extension in web/dist-extension (Load unpacked)
```

In a recent desktop Chrome, click **Enable on-device AI** in the app to download Gemini Nano (a few GB, one time). If the button reports the API as unsupported on an older Chrome, see docs/SETUP.md step 6.

## Repo layout

```
web/src/core/       engine.ts (hybrid pipeline) · detectors.ts · vault.ts · router.ts · config.ts · policy.ts · firebase.ts
web/src/app/        UI shared by the web app and the extension side panel
web/extension/      MV3 manifest, service worker, content script
android/            Kotlin + Compose app (core/Shield.kt, core/ShieldEngine.kt)
ios/PrivacyShield/  SwiftUI app (ShieldCore.swift, ShieldEngine.swift)
firestore.rules · remoteconfig.template.json · seed/   Firebase backend config
```

## License

[Apache 2.0](LICENSE)
