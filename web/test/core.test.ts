import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/core/config';
import { detectPatterns, findAll, luhn, mergeEntities } from '../src/core/detectors';
import { route } from '../src/core/router';
import { findVaultLeaks, rehydrate, tokenize } from '../src/core/vault';
import { SAMPLE_TEXT } from '../src/app/sample';

const types = (t: string) => detectPatterns(t).map((e) => `${e.type}:${e.text}`);

describe('pattern detectors', () => {
  it('finds structured identifiers in the sample', () => {
    const found = types(SAMPLE_TEXT);
    expect(found).toContain('EMAIL:maria.gonzalez@gmail.com');
    expect(found).toContain('PHONE:(312) 555-0187');
    expect(found).toContain('CARD:4111 1111 1111 1111');
    expect(found).toContain('SECRET:sk-proj-7Hq2LxT9vB4mN8pR3sW6yZ1a');
    expect(found).toContain('ACCOUNT_ID:NW-448812');
    expect(found).toContain('DATE_OF_BIRTH:03/14/2011');
    expect(found).toContain('ADDRESS:1842 W Fulton St, Chicago, IL 60612');
  });
  it('validates cards with Luhn and rejects random digits', () => {
    expect(luhn('4111111111111111')).toBe(true);
    expect(types('order 1234 5678 9012 3456')).not.toContain('CARD:1234 5678 9012 3456');
  });
  it('validates IBAN and IPv4', () => {
    expect(types('Pay to GB82 WEST 1234 5698 7654 32 today')).toContain('IBAN:GB82 WEST 1234 5698 7654 32');
    expect(types('server 10.0.12.7 and version 1.2.3.999')).toEqual(['IP:10.0.12.7']);
  });
  it('catches common secret formats', () => {
    expect(types('AKIAIOSFODNN7EXAMPLE')).toEqual(['SECRET:AKIAIOSFODNN7EXAMPLE']);
    expect(types('password: hunter22!')).toEqual(['SECRET:hunter22!']);
    expect(types('ghp_' + 'a'.repeat(36))[0]).toMatch(/^SECRET:/);
  });
  it('does not flag plain prose', () => {
    expect(detectPatterns('We met on Tuesday to discuss the roadmap for Q3.')).toEqual([]);
  });
});

describe('merge + tokenize + restore', () => {
  const text = 'Maria emailed maria@x.io. Later Maria called again.';
  const ents = mergeEntities([
    ...detectPatterns(text),
    ...findAll(text, 'Maria', 'PERSON', 'ai'),
    // overlapping lower-priority AI hit inside the email must be dropped
    { start: 14, end: 19, text: 'maria', type: 'PERSON', source: 'ai' },
  ]);

  it('drops overlaps, preferring pattern hits', () => {
    expect(ents.map((e) => e.type)).toEqual(['PERSON', 'EMAIL', 'PERSON']);
  });
  it('gives the same value the same placeholder', () => {
    const { redacted, vault } = tokenize(text, ents);
    expect(redacted).toBe('[PERSON_1] emailed [EMAIL_1]. Later [PERSON_1] called again.');
    expect(vault).toEqual({ '[PERSON_1]': 'Maria', '[EMAIL_1]': 'maria@x.io' });
  });
  it('restores even when a model mangles placeholders', () => {
    const vault = { '[PERSON_1]': 'Maria', '[EMAIL_1]': 'maria@x.io' };
    expect(rehydrate('Dear [PERSON_1], we wrote to \\[EMAIL_1\\]. PERSON_1 and person 1.', vault)).toBe(
      'Dear Maria, we wrote to maria@x.io. Maria and person 1.', // lowercase prose is left alone
    );
    expect(rehydrate('See Section 2 and [PERSON_9].', vault)).toBe('See Section 2 and [PERSON_9].');
  });
  it('keeps placeholder numbering stable across runs with an existing vault', () => {
    const first = tokenize('Ana and Bo', findAll('Ana and Bo', 'Ana', 'PERSON', 'ai'));
    const second = tokenize('Bo met Ana', [...findAll('Bo met Ana', 'Bo', 'PERSON', 'ai'), ...findAll('Bo met Ana', 'Ana', 'PERSON', 'ai')], first.vault);
    expect(second.redacted).toBe('[PERSON_2] met [PERSON_1]');
  });
  it('the sample leaves no structured secrets behind', () => {
    const { redacted, vault } = tokenize(SAMPLE_TEXT, mergeEntities(detectPatterns(SAMPLE_TEXT)));
    expect(detectPatterns(redacted)).toEqual([]);
    expect(findVaultLeaks(redacted, vault)).toEqual([]);
  });
});

describe('router', () => {
  const base = { task: 'rewrite' as const, chars: 300, online: true, deviceReady: true, userPreference: 'auto' as const };
  it('keeps short tasks on-device', () => {
    expect(route(base, DEFAULT_CONFIG).mode).toBe('prefer_on_device');
  });
  it('sends long tasks to the bigger cloud model', () => {
    const d = route({ ...base, chars: 5000 }, DEFAULT_CONFIG);
    expect(d.mode).toBe('prefer_in_cloud');
    expect(d.model).toBe(DEFAULT_CONFIG.cloudModelHeavy);
  });
  it('goes on-device only when offline', () => {
    expect(route({ ...base, online: false, chars: 9000 }, DEFAULT_CONFIG).mode).toBe('only_on_device');
  });
});

import { tidyUnknownPlaceholders } from '../src/core/vault';

describe('tidyUnknownPlaceholders', () => {
  it('turns invented placeholders into plain fill-ins and keeps real ones', () => {
    const vault = { '[PERSON_1]': 'Sarah Johnson' };
    const out = tidyUnknownPlaceholders('Hi [PERSON_1], thanks.\n\nBest,\n[PERSON_2] and \\[EMAIL_3\\]', vault);
    expect(out).toBe('Hi [PERSON_1], thanks.\n\nBest,\n[name] and [email]');
  });
  it('leaves ordinary bracketed text alone', () => {
    expect(tidyUnknownPlaceholders('See [note] and [NUMBER].', {})).toBe('See [note] and [NUMBER].');
  });
});
