import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase/ai', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    getGenerativeModel: (_ai: unknown, params: any) => ({
      generateContentStream: async () => {
        if (params.inCloudParams.model === 'heavy') return new Promise(() => {}); // never answers
        const chunks = ['Hi [PERSON_1], ', 'done.\n[PERSON_2]'];
        return {
          stream: (async function* () { for (const c of chunks) yield { text: () => c }; })(),
          response: Promise.resolve({ inferenceSource: 'in_cloud' }),
        };
      },
    }),
  };
});

import { ShieldEngine } from '../src/core/engine';
import { DEFAULT_CONFIG } from '../src/core/config';

describe('cloud fallback', () => {
  it('falls back to the light model when the heavy one hangs', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    const logs: string[] = [];
    const cfg = { ...DEFAULT_CONFIG, cloudModel: 'light', cloudModelHeavy: 'heavy', cloudHeavyTimeoutMs: 50 };
    const engine = new ShieldEngine({} as any, cfg, (e) => logs.push(e.step));
    const res = await engine.assist({
      redacted: 'Hello from [PERSON_1]', vault: { '[PERSON_1]': 'Sarah' }, task: 'explain', instruction: '', preference: 'cloud',
    });
    expect(res.fellBack).toBe(true);
    expect(res.decision.model).toBe('light');
    expect(res.rehydrated).toBe('Hi Sarah, done.\n[name]');
    expect(logs).toContain('Fallback');
  });
});

describe('mid-stream stall', () => {
  it('falls back when the heavy model starts and then stalls', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    const { ShieldEngine: E } = await import('../src/core/engine');
    const ai: any = await import('firebase/ai');
    const spy = vi.spyOn(ai, 'getGenerativeModel');
    spy.mockImplementation((_a: any, params: any) => ({
      generateContentStream: async () => ({
        stream: (async function* () {
          yield { text: () => (params.inCloudParams.model === 'heavy' ? 'partial ' : 'ok') };
          if (params.inCloudParams.model === 'heavy') await new Promise(() => {}); // stalls forever
        })(),
        response: Promise.resolve({ inferenceSource: 'in_cloud' }),
      }),
    }) as any);
    const cfg = { ...DEFAULT_CONFIG, cloudModel: 'light', cloudModelHeavy: 'heavy', cloudHeavyTimeoutMs: 50 };
    const engine = new E({} as any, cfg, () => {});
    const res = await engine.assist({ redacted: 'x', vault: {}, task: 'explain', instruction: '', preference: 'cloud' });
    expect(res.fellBack).toBe(true);
    expect(res.rehydrated).toBe('ok');
    spy.mockRestore();
  });
});
