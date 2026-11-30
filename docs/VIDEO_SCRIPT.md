# Demo video script (about 2:40, hard cap 3:00)

Judges only watch the first 3 minutes. Record at 1080p with the cursor visible and browser zoom at 110%. Use the Sarah sample text, so nothing real is on screen. Upload to YouTube as **Public** or **Unlisted**, in English, with captions on.

**Before recording:** in Remote Config set `cloud_model_heavy` to `gemini-3.5-flash-lite` and **Publish**, so cloud answers come back fast. Reload the app and confirm the green **Gemini Nano ready** chip.

Sample text:
> Hi, this is Sarah Johnson (sarah.johnson@example.com). My son Leo was diagnosed with asthma last week. Please update the card ending 4242 4242 4242 4242 and call me at (312) 555-0187.

| Time | On screen | Voice-over |
|---|---|---|
| **0:00–0:15** Hook | Sample text in a chatbot box, *not sent*. Circle the name, diagnosis, card, phone. | "This is what people paste into AI every day: a name, a child's diagnosis, a card number. Once you hit send, it's gone." |
| **0:15–0:25** Title | Privacy Shield header + tagline. | "Privacy Shield lets you use any AI without handing it your secrets, using Firebase AI Logic hybrid inference." |
| **0:25–1:00** Detect on-device | Live site. Green "Gemini Nano ready" chip. Paste → **Shield it**. Highlights. Banner "Contextual scan ran on-device with Gemini Nano". Zoom on **Safe to share**: only `[PERSON_1]`, `[HEALTH_1]`, `[CARD_1]`… | "Rules catch cards, emails and phones. Gemini Nano, on this laptop, catches what rules can't: names and health details. This step is ONLY_ON_DEVICE. If there's no local model, we never fall back to the cloud; raw text never leaves." |
| **1:00–1:35** Hybrid assist | **Draft reply** + Smart route → badge "Ran on-device · Gemini Nano". Then **Explain** + Cloud first → badge "Ran in cloud". Open the ledger entry "Exactly what left this device": placeholders only. Real names in the answer. | "Short tasks stay on Nano: free and instant. Bigger ones go to Gemini in the cloud, and the ledger shows exactly what was sent: placeholders only. The real names come back here, on the device." |
| **1:35–1:50** Live control | Firebase console → Remote Config showing `cloud_model_heavy` and `cloud_heavy_timeout_ms`. | "Routing, models and a stall-fallback timeout live in Remote Config. When a cloud model stalled during testing, the app fell back automatically, and we tuned it live, with no redeploy." |
| **1:50–2:15** Chrome extension | Any web page: select text → right-click **Shield this text** → side panel shields it → **Insert into page**. Paste a chatbot answer into **Restore** → names return. | "As a Chrome extension it works on any site: shield, send, restore." |
| **2:15–2:40** Security + close | App Check page: Firebase AI Logic **Enforced**, 100% verified. README diagram. End card: live URL + GitHub. | "App Check is enforced, with invisible reCAPTCHA on the site and per-device tokens kept out of every build. Detection runs on users' own hardware, so cost stays flat as users grow. Privacy Shield: the cloud's power, without the cloud seeing your secrets." |

## Recording tips
- Record each segment separately and cut them together (iMovie or QuickTime is enough). Keep narration fast and confident.
- Never show `.env` files, Terminal output with tokens, or the App Check debug-token dialog.
- Make the "Exactly what left this device" moment big: zoom in. It's the shot judges will remember.
- Turn on YouTube auto-captions, then fix product names ("Gemini Nano", "Firebase").
- Afterwards you can set `cloud_model_heavy` back to `gemini-3.5-flash` (the fallback keeps it safe either way).
