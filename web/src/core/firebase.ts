import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export interface FirebaseHandles {
  app: FirebaseApp;
  ai: AI;
  appCheckMode: 'recaptcha' | 'debug';
}

export function initFirebase(): FirebaseHandles {
  if (!firebaseConfig.apiKey) {
    throw new Error('Missing Firebase config. Copy .env.example to .env and fill it in (see docs/SETUP.md).');
  }
  const app = initializeApp(firebaseConfig);

  // App Check is required by Firebase AI Logic. Web pages use reCAPTCHA Enterprise;
  // the Chrome extension (chrome-extension:// origin) and localhost use a registered debug token.
  const siteKey = env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
  const isExtension = location.protocol === 'chrome-extension:';
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  let appCheckMode: FirebaseHandles['appCheckMode'] = 'recaptcha';
  if (isExtension || isLocal || !siteKey) {
    (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = env.VITE_APPCHECK_DEBUG_TOKEN || true;
    appCheckMode = 'debug';
  }
  initializeAppCheck(app, {
    // With a debug token set, the SDK uses the debug provider regardless of this provider.
    provider: new ReCaptchaEnterpriseProvider(siteKey || 'debug-mode'),
    isTokenAutoRefreshEnabled: true,
  });

  const ai = getAI(app, { backend: new GoogleAIBackend() });
  return { app, ai, appCheckMode };
}
