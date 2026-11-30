import type { FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { doc, getDoc, getFirestore } from 'firebase/firestore';
import type { EntityType } from './types';

/**
 * Policy packs let a team share redaction rules (client names, project
 * codenames, internal hostnames) from one Firestore document. Only the
 * *rules* live in Firestore; user text never does.
 */
export interface PolicyPack {
  code: string;
  name: string;
  terms: { term: string; type: EntityType }[];
  patterns: { name: string; regex: string }[];
}

const CACHE_KEY = 'ps.policyPack';

export function cachedPack(): PolicyPack | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? (JSON.parse(raw) as PolicyPack) : null;
  } catch {
    return null;
  }
}

export function clearPack() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    /* ignore */
  }
}

export async function joinPack(app: FirebaseApp, code: string): Promise<PolicyPack> {
  const auth = getAuth(app);
  if (!auth.currentUser) await signInAnonymously(auth);
  const snap = await getDoc(doc(getFirestore(app), 'policyPacks', code.trim().toLowerCase()));
  if (!snap.exists()) throw new Error(`No policy pack named "${code}"`);
  const d = snap.data();
  const pack: PolicyPack = {
    code: snap.id,
    name: String(d.name ?? snap.id),
    terms: Array.isArray(d.terms) ? d.terms : [],
    patterns: Array.isArray(d.patterns) ? d.patterns : [],
  };
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(pack));
  } catch {
    /* ignore */
  }
  return pack;
}
