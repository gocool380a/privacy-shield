import type { Entity } from './types';

/**
 * Reversible tokenization. Sensitive values are swapped for stable placeholders
 * like [PERSON_1]; the mapping (the "vault") never leaves the device. The same
 * value always maps to the same placeholder, so the cloud model can still
 * reason about "who said what" without knowing who anyone is.
 */
export function tokenize(text: string, entities: Entity[], existing: Record<string, string> = {}) {
  const vault: Record<string, string> = { ...existing };
  const reverse = new Map<string, string>();
  const counters = new Map<string, number>();
  for (const [ph, val] of Object.entries(vault)) {
    reverse.set(norm(val), ph);
    const m = /^\[([A-Z_]+)_(\d+)\]$/.exec(ph);
    if (m) counters.set(m[1], Math.max(counters.get(m[1]) ?? 0, Number(m[2])));
  }

  let out = '';
  let cursor = 0;
  for (const e of [...entities].sort((a, b) => a.start - b.start)) {
    if (e.start < cursor) continue;
    out += text.slice(cursor, e.start);
    const key = norm(e.text);
    let ph = reverse.get(key);
    if (!ph) {
      const n = (counters.get(e.type) ?? 0) + 1;
      counters.set(e.type, n);
      ph = `[${e.type}_${n}]`;
      reverse.set(key, ph);
      vault[ph] = e.text;
    }
    out += ph;
    cursor = e.end;
  }
  out += text.slice(cursor);
  return { redacted: out, vault };
}

function norm(s: string) {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Put the real values back. Tolerates the ways models mangle placeholders:
 * dropped brackets, changed case, "PERSON 1", markdown escaping.
 */
export function rehydrate(text: string, vault: Record<string, string>): string {
  return text.replace(/\\?\[?\b([A-Z][A-Z_]*?)[_ ](\d+)\b\\?\]?/g, (match, type: string, n: string) => {
    const key = `[${type.toUpperCase()}_${n}]`;
    return key in vault ? vault[key] : match;
  });
}

/** Returns any original sensitive values that appear in a payload. */
export function findVaultLeaks(payload: string, vault: Record<string, string>): string[] {
  const lower = payload.toLowerCase();
  return Object.values(vault).filter((v) => v.length >= 3 && lower.includes(v.toLowerCase()));
}

/**
 * Models sometimes invent placeholders that are not in the vault (for example a
 * "[PERSON_1]" signature line, or "[NUMBER]"). After restoring real values,
 * turn any leftover invented placeholder into a plain fill-in blank such as
 * "[name]" so the answer reads naturally and never shows our internal format.
 */
const FILL_IN: Record<string, string> = {
  PERSON: 'name', EMAIL: 'email', PHONE: 'phone', CARD: 'card number', ADDRESS: 'address',
  ORG: 'organization', LOCATION: 'place', HEALTH: 'condition', ACCOUNT_ID: 'account number',
  SECRET: 'secret', CUSTOM: 'detail',
};
export function tidyUnknownPlaceholders(text: string, vault: Record<string, string>): string {
  return text.replace(/\\?\[([A-Z][A-Z_]*?)_(\d+)\\?\]/g, (match, type: string, n: string) => {
    if (`[${type}_${n}]` in vault) return match;
    return `[${FILL_IN[type] ?? type.toLowerCase().replace(/_/g, ' ')}]`;
  });
}
