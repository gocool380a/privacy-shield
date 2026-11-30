# Devpost submission text

Copy each section into the matching Devpost field.

---

**Project name:** Privacy Shield

**Tagline (≤ 200 chars):** Use any AI without handing it your secrets. Gemini Nano strips personal data on your device, the cloud only ever sees placeholders, and the real values come back locally.

**Platforms:** Web (Chrome desktop) · Chrome extension. Android and iOS ports are included as source (not yet verified on device).

---

## Inspiration

Every day, support agents, nurses, lawyers and engineers paste customer emails, patient notes and stack traces full of API keys into AI chatbots. Companies respond by banning AI outright, or by hoping nothing sensitive gets pasted. We wanted a third option: **let people use the best cloud models while their personal data never leaves the device.** That needs a model that runs locally, which is exactly what on-device hybrid inference makes possible.

## What it does

Privacy Shield is a privacy layer that sits between you and any AI.

1. **Detect, on-device.** Paste text, or right-click "Shield this text" on any page with the Chrome extension. Gemini Nano finds names, addresses, organisations, health details and record numbers. Deterministic rules catch emails, cards (Luhn-checked), IBANs, SSNs and API keys. A team **policy pack** adds client names and codenames.
2. **Tokenize.** Each value becomes a stable placeholder (`Maria Gonzalez → [PERSON_1]`). The mapping stays on the device. You can click any highlight to allow or protect it.
3. **Ask AI safely.** Draft a reply, rewrite, summarize or explain. A smart router decides per request: short tasks run on Gemini Nano (free, instant, offline-capable); long or open-ended ones go to a larger Gemini model in the cloud, with **only the redacted text**.
4. **Restore.** The real names come back into the answer locally. You can also paste an answer from ChatGPT or Claude and restore it the same way.

A live **Privacy Ledger** shows every step, where it ran (on-device / cloud / local rules), and exactly what bytes left the device.

## How we built it: Firebase AI Logic

Hybrid inference is the core of the design. We use it in two different ways on purpose:

- **Detection uses `InferenceMode.ONLY_ON_DEVICE`** with a JSON-schema `responseConstraint` passed through `onDeviceParams.promptOptions`. If no local model is available, we deliberately **do not** fall back to the cloud: raw text never leaves the device, so the app falls back to local rules instead.
- **Assist uses `PREFER_ON_DEVICE` or `PREFER_IN_CLOUD`, chosen per request** by a router whose thresholds and cloud models (`gemini-3.5-flash-lite` / `gemini-3.5-flash`, set via `inCloudParams`) come from **Remote Config**. Offline requests switch to `ONLY_ON_DEVICE`.
- We read **`response.inferenceSource`** on every call to label the result and write the ledger, and we stream answers with `generateContentStream`.
- `initializeDeviceModel()` is wired to an "Enable on-device AI" button with live download progress.
- **Resilient cloud path.** If the larger cloud model doesn't start answering, or stalls mid-answer, within `cloud_heavy_timeout_ms` (Remote Config), the request is retried on the lighter model. The ledger shows `Request sent` → `Fallback` → which model actually answered. We added this after `gemini-3.5-flash` began stalling during testing; the fix was tuned live through Remote Config.
- **App Check, enforced.** The hosted site uses invisible reCAPTCHA Enterprise locked to the app's own domains; local development and each extension install use their own debug tokens, which are never baked into a build. The browser API key is restricted to the app's websites and Firebase APIs.
- **Firestore** stores team policy packs (rules only, never user text), behind **Anonymous Auth** and locked-down security rules (read one pack by code, no listing, admin-only writes).
- **Android and iOS ports** of the same engine are included as source (`firebase-ai-ondevice` on Android; Apple Foundation Models with `@Generable` plus `GeminiLanguageModel` on iOS). We prioritised a polished, secured web + extension experience for this submission and haven't yet verified the mobile builds on device.

Safety rails: a **leak guard** re-scans every outgoing payload and blocks the request if any original value is still present. A **hallucination guard** keeps only detections that literally appear in the text. The vault lives only in memory (`chrome.storage.session` in the extension).

## Built to scale

The expensive part, reading every character of sensitive text, runs on users' own hardware at zero marginal cost. Cloud spend grows only with heavy requests, not with the number of users. Routing, models and a kill switch are all live-tunable through Remote Config without shipping an update. Policy packs roll out a team's rules from one Firestore document. The engine design uses one placeholder format, so ports to Kotlin and Swift (included) can restore each other's placeholders. The core logic is unit-tested (17 tests, including the cloud fallback and stall detection) and CI runs on every push.

## Challenges we ran into

- **The "fallback paradox."** Hybrid SDKs naturally fall back to the cloud, but for privacy detection that would defeat the purpose. Splitting the pipeline into an on-device-only detection step and a hybrid assist step fixed this.
- Small on-device models invent or paraphrase entities. Our hallucination guard keeps only exact matches, and placeholder restore tolerates models that drop brackets or escape them in markdown.
- **A cloud model that stalled.** Mid-build, requests to the larger model began hanging with no error. Firebase AI monitoring traces showed nothing arriving, and App Check metrics showed nothing rejected, which pointed at the model rather than our security setup. We added first-chunk and between-chunk stall detection with automatic fallback, controlled from Remote Config.
- **Securing a public client app.** Keys in a web page are public by design, so we layered invisible reCAPTCHA Enterprise, enforced App Check, domain-restricted API keys and per-device debug tokens kept out of every build.

## Accomplishments we're proud of

- A live, secured web app and a Chrome extension sharing one engine and one placeholder format.
- A Privacy Ledger that makes hybrid inference *visible*: users can see exactly what left their device.
- Unit tests check that no structured identifier from the sample survives redaction, that the leak guard blocks any payload that still contains one, and that a stalled model falls back cleanly.

## What we learned

On-device models aren't just a cheaper cloud. They make possible a class of features (pre-processing data you can't send anywhere) that cloud models can't do at all.

## What's next

- Verify and ship the Android and iOS apps.
- Inline "shield before send" buttons inside ChatGPT, Gemini and Claude.
- App Check replay protection (limited-use tokens).
- An admin console for policy packs, with per-team analytics (counts only).
- Image and PDF redaction with on-device multimodal models.

## What we built during the submission period

Everything: this is a new project built from scratch for #BuildHybridAI 2026.

## Built with

firebase-ai-logic · gemini-nano · gemini · chrome-prompt-api · firebase-app-check · recaptcha-enterprise · firebase-remote-config · cloud-firestore · firebase-authentication · firebase-hosting · typescript · vite · chrome-extensions

## Links

- Live web app: https://privacy-shield-33c64.web.app (Chrome on desktop for on-device Gemini Nano)
- Source (Apache-2.0): https://github.com/gocool380a/privacy-shield
- Chrome extension: build from source (`web/`, `npm run build:ext`), load unpacked. Cloud features need the install's App Check debug token registered; the hosted site needs nothing.
- Video: https://youtu.be/…
