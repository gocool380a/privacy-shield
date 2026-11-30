import type { Entity, EntityType } from './types';

/**
 * Deterministic, instant, always-local detectors. These run before any model,
 * on every platform, so structured identifiers are caught even when no
 * on-device model exists. They also act as the final "leak guard" on anything
 * about to be sent to the cloud.
 */
interface PatternDef {
  type: EntityType;
  re: RegExp;
  validate?: (m: string) => boolean;
}

export function luhn(num: string): boolean {
  const digits = num.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

function ibanValid(raw: string): boolean {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  if (s.length < 15 || s.length > 34) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const code = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of code) rem = (rem * 10 + (c.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1;
}

function ipv4Valid(s: string): boolean {
  const parts = s.split('.');
  return parts.length === 4 && parts.every((p) => Number(p) <= 255 && String(Number(p)) === p);
}

export const PATTERNS: PatternDef[] = [
  // Secrets first: they are the most dangerous to leak.
  { type: 'SECRET', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/g },
  { type: 'SECRET', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g }, // AWS access key
  { type: 'SECRET', re: /\bAIza[0-9A-Za-z_\-]{35}\b/g }, // Google API key
  { type: 'SECRET', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g }, // GitHub token
  { type: 'SECRET', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g }, // Slack token
  { type: 'SECRET', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_\-]{20,}\b/g }, // OpenAI / Anthropic style
  { type: 'SECRET', re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g }, // Stripe
  { type: 'SECRET', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g }, // JWT
  {
    type: 'SECRET',
    // key=value style secrets: password: hunter2, api_key="...", token ...
    re: /(?<=\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[:=]\s*["']?)[^\s"',;]{6,}/gi,
  },
  { type: 'EMAIL', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { type: 'IBAN', re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, validate: ibanValid },
  { type: 'CARD', re: /\b(?:\d[ -]?){12,18}\d\b/g, validate: luhn },
  { type: 'SSN', re: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g },
  {
    type: 'PHONE',
    re: /(?<![\w+])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}(?!\w)/g,
    validate: (m) => {
      const d = m.replace(/\D/g, '');
      return d.length >= 9 && d.length <= 15;
    },
  },
  {
    type: 'ADDRESS',
    // US/UK-style street addresses, optionally followed by city, state and ZIP.
    re: /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Ct|Court|Pl|Place|Terrace|Pkwy|Hwy)\b\.?(?:,?\s+(?:Apt|Suite|Unit|#)\s*\w+)?(?:,\s*[A-Z][a-zA-Z .]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/g,
  },
  { type: 'IP', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, validate: ipv4Valid },
  {
    type: 'DATE_OF_BIRTH',
    re: /(?<=\b(?:DOB|D\.O\.B\.|date of birth|born(?: on)?)[:\s]+)(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Z][a-z]+ \d{1,2},? \d{4})/gi,
  },
  {
    type: 'ACCOUNT_ID',
    re: /(?<=\b(?:account|acct|policy|member|patient|MRN|case|customer|invoice|order)(?:\s*(?:no\.?|number|#|id))?[:#\s]+)[A-Z0-9][A-Z0-9-]{4,}\b/gi,
    validate: (m) => /\d/.test(m),
  },
];

const PLACEHOLDER = /^\[[A-Z_]+_\d+\]$/;

export function detectPatterns(text: string): Entity[] {
  const out: Entity[] = [];
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of text.matchAll(p.re)) {
      const value = m[0];
      if (!value.trim() || PLACEHOLDER.test(value.trim())) continue;
      if (p.validate && !p.validate(value)) continue;
      const start = m.index ?? 0;
      out.push({ start, end: start + value.length, text: value, type: p.type, source: 'pattern' });
    }
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Find every occurrence of a literal term (case-insensitive, word-bounded where sensible). */
export function findAll(text: string, term: string, type: EntityType, source: Entity['source']): Entity[] {
  const t = term.trim();
  if (t.length < 2) return [];
  const wordish = /^\w/.test(t) && /\w$/.test(t);
  const re = new RegExp(wordish ? `\\b${escapeRe(t)}\\b` : escapeRe(t), 'gi');
  const out: Entity[] = [];
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    out.push({ start, end: start + m[0].length, text: m[0], type, source });
  }
  return out;
}

const PRIORITY: Record<Entity['source'], number> = { pattern: 3, policy: 2, ai: 1 };

/**
 * Merge detections from all sources: drop overlaps, preferring the most
 * trustworthy source, then the longest span.
 */
export function mergeEntities(all: Entity[]): Entity[] {
  const sorted = [...all].sort(
    (a, b) =>
      PRIORITY[b.source] - PRIORITY[a.source] || b.end - b.start - (a.end - a.start) || a.start - b.start,
  );
  const kept: Entity[] = [];
  for (const e of sorted) {
    if (kept.some((k) => e.start < k.end && k.start < e.end)) continue;
    kept.push(e);
  }
  return kept.sort((a, b) => a.start - b.start);
}
