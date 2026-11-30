# Setup guide (from zero)

About 30 minutes for web and the extension, plus about 30 minutes each for Android and iOS.

## 0. Install tools

- Node.js 20 or newer
- Firebase CLI: `npm install -g firebase-tools`, then `firebase login`
- Chrome 139 or newer on desktop
- Android Studio (latest) for Android
- Xcode 27 for iOS

## 1. Create the Firebase project

1. Go to <https://console.firebase.google.com> → **Create a project** (Analytics is optional).
2. Open **AI Services → AI Logic** → **Get started** → choose **Gemini Developer API**. This also turns on App Check enforcement for AI Logic, which the hackathon requires.
3. Upgrade to **Blaze** only if the console asks. The Gemini Developer API has a free tier.

## 2. Web app config

1. **Project settings → Your apps → Add app → Web**, name it "Privacy Shield Web". Tick **Firebase Hosting**.
2. Copy the config values into `web/.env` (start from `web/.env.example`).
3. Put your project ID into `.firebaserc` (this repo uses `privacy-shield-33c64`):
   ```json
   { "projects": { "default": "YOUR_PROJECT_ID" } }
   ```

## 3. App Check

**Hosted site (reCAPTCHA Enterprise, invisible)**
1. Create a key in Google Cloud → **Security → reCAPTCHA** (shown in Firebase as "Fraud Defense"): platform **Web**, score-based (no checkbox). Domains: `YOUR_PROJECT_ID.web.app` and `YOUR_PROJECT_ID.firebaseapp.com`. **Do not add `localhost`**: anyone can serve a copy of the site from their own localhost.
2. **App Check → Apps → your web app → Fraud Defense (reCAPTCHA Enterprise)** → paste the key ID → Save. Put the same key ID in `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` in `web/.env`.

**Localhost (dev-only debug token)**
1. `cd web && echo "VITE_APPCHECK_DEBUG_TOKEN=$(uuidgen | tr A-Z a-z)" > .env.development.local`. Vite only loads this file for `npm run dev`, so the token is never in a production build. Leave `VITE_APPCHECK_DEBUG_TOKEN` empty in `web/.env`.
2. **App Check → Apps → web app → ⋮ → Manage debug tokens → Add** and paste the same value.

**Chrome extension (per-install debug token)**
The extension build contains no token. On first run each install generates its own and prints `App Check debug token: …` in the side panel's console (right-click the panel → Inspect). Register only the installs you trust. Other copies still work on-device; their cloud calls are rejected.

**Enforce**
1. Check **App Check → APIs → Firebase AI Logic** shows your traffic as verified, then **Set up → Enforce** (replay protection optional).
2. Lock the browser API key: Google Cloud → **APIs & Services → Credentials → Browser key** → Websites: `https://YOUR_PROJECT_ID.web.app/*`, `https://YOUR_PROJECT_ID.firebaseapp.com/*`, `http://localhost:5173/*`. Keep the Firebase API restrictions. (`firebase.json` sets `Referrer-Policy: strict-origin` so the site name is sent.)
3. Before every deploy, check no token is in the build: `grep -rl "$(cut -d= -f2 web/.env.development.local)" web/dist || echo CLEAN`.

## 4. Auth, Firestore and policy packs (optional but recommended)

1. **Authentication → Sign-in method → Anonymous → Enable**.
2. **Firestore Database → Create database** (production mode; region near you).
3. Create the demo pack: **Firestore → Start collection** `policyPacks` → Document ID `demo`, with these fields (copied from `seed/policyPacks.demo.json`):
   - `name` (string): `Northwind Health (demo)`
   - `terms` (array of maps): `{term: "Northwind Health", type: "ORG"}`, `{term: "Project Bluebird", type: "CUSTOM"}`, `{term: "Ravi", type: "PERSON"}`
   - `patterns` (array of maps): `{name: "Internal hostnames", regex: "\b[a-z0-9-]+\.corp\.northwind\.internal\b"}`

## 5. Deploy rules, Remote Config and the web app

```bash
cd web && npm install && npm test && npm run build && cd ..
firebase deploy --only hosting,firestore:rules,remoteconfig
```

Your hosted URL is `https://YOUR_PROJECT_ID.web.app`. Put it in the README and on Devpost.

## 6. Turn on Gemini Nano in Chrome

1. Open the app in a recent desktop Chrome and click **Enable on-device AI**. (Only if Chrome reports the Prompt API as unsupported: enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and restart.)
2. Wait for the download. The first download takes a few minutes; the chip turns green when it's ready.
3. Check in DevTools: `await LanguageModel.availability()` should return `"available"`.

Hardware: Gemini Nano needs a desktop that meets Chrome's Prompt API hardware requirements (plenty of free disk space and a capable GPU or CPU; see developer.chrome.com/docs/ai). If your machine can't run it, the app still works in "rules + cloud" mode, but record the demo on a machine that can.

## 7. Chrome extension

```bash
cd web && npm run build:ext
```
1. Open `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose `web/dist-extension`.
2. Pin it. Click the icon (or press Alt+Shift+S) to open the side panel. Or select text on any page → right-click → **Shield this text before using AI**.
3. Get the install's own App Check debug token (see step 3) and register it. Never ship a build with a token baked in.

## 8. Android

1. In Firebase: **Add app → Android**, package `dev.privacyshield.app`. Download `google-services.json` into `android/app/`.
2. Open `android/` in Android Studio. Accept any Gradle or AGP upgrade it suggests, then **Run** on a phone that supports Gemini Nano (for example a recent Pixel or Galaxy flagship; see the ML Kit GenAI supported-devices list).
3. In **Logcat**, filter for `DebugAppCheckProvider`, copy the debug token, and add it under **App Check → Android app → Manage debug tokens**. Also register **Play Integrity** for the app.
4. In the app, tap **Download** next to the Gemini Nano chip if it shows "downloadable".
5. Try it: select text in any app → **Privacy Shield** in the selection menu, or **Share → Privacy Shield**.

## 9. iOS

1. In Firebase: **Add app → Apple**, bundle ID `dev.privacyshield.app`. Download `GoogleService-Info.plist`.
2. In Xcode 27: **File → New → Project → iOS App** named `PrivacyShield` (SwiftUI, Swift), deployment target iOS 27. Delete the generated `ContentView.swift` and `PrivacyShieldApp.swift`.
3. Drag in all four files from `ios/PrivacyShield/`, plus `GoogleService-Info.plist`.
4. **File → Add Package Dependencies** → `https://github.com/firebase/firebase-ios-sdk` (13.2.0 or newer) → add **FirebaseAILogic**, **FirebaseAppCheck**, **FirebaseCore** and **FirebaseRemoteConfig**.
5. Enable the **App Attest** capability. Run on an Apple Intelligence device with Apple Intelligence turned on.
6. Copy the App Check debug token from the Xcode console and register it under the iOS app in App Check.

## 10. Publish the repo

```bash
git init && git add . && git commit -m "Privacy Shield: hybrid on-device + cloud privacy layer for AI"
gh repo create privacy-shield --public --source=. --push
```
On GitHub, open the repo's **About** gear and make sure the license shows **Apache-2.0**. The judges check this.
