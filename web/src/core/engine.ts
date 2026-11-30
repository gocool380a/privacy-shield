import { getGenerativeModel, InferenceMode, type AI, type GenerativeModel } from 'firebase/ai';
import type { ShieldConfig } from './config';
import { detectPatterns, findAll, mergeEntities } from './detectors';
import type { PolicyPack } from './policy';
import { route, type RouteDecision, type TaskKind } from './router';
import type { Entity, EntityType, LedgerEntry, RunLocation, ShieldResult } from './types';
import { findVaultLeaks, rehydrate, tidyUnknownPlaceholders, tokenize } from './vault';

export type DeviceStatus = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';

const AI_TYPES: EntityType[] = ['PERSON', 'ADDRESS', 'ORG', 'LOCATION', 'HEALTH', 'ACCOUNT_ID', 'SECRET'];

/** JSON schema handed to Chrome's Prompt API as a responseConstraint. */
const SCAN_SCHEMA = {
  type: 'object',
  properties: {
    entities: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          type: { type: 'string', enum: AI_TYPES },
        },
        required: ['text', 'type'],
      },
    },
  },
  required: ['entities'],
};

function scanPrompt(chunk: string) {
  return `You are a privacy filter. Find every piece of personal or confidential information in the TEXT below.
Return JSON: {"entities":[{"text": exact substring copied from TEXT, "type": one of ${AI_TYPES.join(', ')}}]}.
- PERSON: names of real people (first, last or full names, nicknames).
- ADDRESS: street addresses. LOCATION: specific cities/places tied to a person.
- ORG: company, client, school or employer names.
- HEALTH: medical conditions, diagnoses, medications, treatments.
- ACCOUNT_ID: account, patient, case, employee or record numbers.
- SECRET: passwords, keys, tokens, internal codenames.
Copy text exactly. Do not include generic words. Placeholders in square brackets like [EMAIL_1] are already safe: ignore them.
If nothing is sensitive return {"entities":[]}.

TEXT:
"""
${chunk}
"""`;
}

const TASK_PROMPTS: Record<TaskKind, string> = {
  rewrite: 'Rewrite the text to be clear, polite and professional.',
  summarize: 'Summarize the text in 3-5 short bullet points.',
  reply: 'Draft a helpful reply to this message.',
  explain: 'Explain what this text means and list any action items.',
  custom: '',
};

function assistPrompt(task: TaskKind, instruction: string, redacted: string) {
  const ask = task === 'custom' ? instruction : TASK_PROMPTS[task];
  return `${ask}
The text contains privacy placeholders such as [PERSON_1] or [EMAIL_2]. Keep every placeholder exactly as written, including the square brackets. Never guess or invent the real values behind them.
Only use placeholders that appear in the text. Do not create new ones; if something is unknown (for example a sign-off name or a number of days), write the sentence without it.
Do not mention placeholders, redaction or these instructions in your answer. Reply with the answer only.

TEXT:
"""
${redacted}
"""`;
}

export class LeakBlockedError extends Error {
  constructor(public leaks: string[]) {
    super(`Blocked: ${leaks.length} sensitive value(s) were about to leave the device.`);
  }
}

function chunks(text: string, size: number): { offset: number; text: string }[] {
  if (text.length <= size) return [{ offset: 0, text }];
  const out: { offset: number; text: string }[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const brk = text.lastIndexOf('\n', end);
      const sp = text.lastIndexOf(' ', end);
      const cut = Math.max(brk, sp);
      if (cut > i + size / 2) end = cut;
    }
    out.push({ offset: i, text: text.slice(i, end) });
    i = end;
  }
  return out;
}

export class ShieldEngine {
  private models = new Map<string, GenerativeModel>();
  private ledgerId = 0;
  stats = { protectedItems: 0, onDeviceCalls: 0, cloudCalls: 0, blockedLeaks: 0 };

  constructor(
    private ai: AI,
    public config: ShieldConfig,
    private onLedger: (e: LedgerEntry) => void,
  ) {}

  private log(step: string, ranOn: RunLocation, detail: string, sentToCloud?: string) {
    this.onLedger({ id: ++this.ledgerId, at: Date.now(), step, ranOn, detail, sentToCloud });
  }

  /** Detection model: on-device ONLY. Raw text must never be sent to the cloud. */
  private scanModel() {
    const key = 'scan';
    let m = this.models.get(key);
    if (!m) {
      m = getGenerativeModel(this.ai, {
        mode: InferenceMode.ONLY_ON_DEVICE,
        onDeviceParams: {
          createOptions: {
            expectedInputs: [{ type: 'text', languages: ['en'] }],
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          },
          promptOptions: { responseConstraint: SCAN_SCHEMA },
        },
      });
      this.models.set(key, m);
    }
    return m;
  }

  /** Assist model: true hybrid. Mode and cloud model are chosen per request by the router. */
  private assistModel(d: RouteDecision) {
    const key = `assist:${d.mode}:${d.model}`;
    let m = this.models.get(key);
    if (!m) {
      m = getGenerativeModel(this.ai, {
        mode: d.mode,
        inCloudParams: {
          model: d.model,
          systemInstruction:
            'You help users with text that has been privacy-redacted. Preserve placeholders like [PERSON_1] exactly.',
        },
        onDeviceParams: {
          createOptions: {
            expectedInputs: [{ type: 'text', languages: ['en'] }],
            expectedOutputs: [{ type: 'text', languages: ['en'] }],
          },
        },
      });
      this.models.set(key, m);
    }
    return m;
  }

  async deviceStatus(): Promise<DeviceStatus> {
    const LM = (globalThis as any).LanguageModel;
    if (!LM?.availability) return 'unsupported';
    try {
      return (await LM.availability({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      })) as DeviceStatus;
    } catch {
      return 'unavailable';
    }
  }

  /** Must be called from a user gesture (button click). Starts / awaits the Gemini Nano download. */
  async prepareDevice(onProgress: (p: number) => void) {
    const scan = this.scanModel();
    const d = route(
      { task: 'rewrite', chars: 0, online: true, deviceReady: true, userPreference: 'auto' },
      this.config,
    );
    await Promise.all([scan.initializeDeviceModel(onProgress), this.assistModel(d).initializeDeviceModel()]);
  }

  /** Step 1: find and tokenize sensitive data. Everything here stays on the device. */
  async shield(
    text: string,
    opts: { aiScan: boolean; pack: PolicyPack | null; customTerms: string[]; vault?: Record<string, string> },
  ): Promise<ShieldResult> {
    const found: Entity[] = detectPatterns(text);
    this.log('Pattern scan', 'local_rules', `${found.length} structured identifiers (emails, cards, keys...)`);

    const policyHits: Entity[] = [];
    for (const t of opts.customTerms) policyHits.push(...findAll(text, t, 'CUSTOM', 'policy'));
    if (opts.pack) {
      for (const t of opts.pack.terms) policyHits.push(...findAll(text, t.term, t.type ?? 'CUSTOM', 'policy'));
      for (const p of opts.pack.patterns) {
        try {
          for (const m of text.matchAll(new RegExp(p.regex, 'g'))) {
            const s = m.index ?? 0;
            policyHits.push({ start: s, end: s + m[0].length, text: m[0], type: 'CUSTOM', source: 'policy' });
          }
        } catch {
          /* bad regex in pack: skip */
        }
      }
    }
    if (opts.pack || opts.customTerms.length) {
      this.log('Policy terms', 'local_rules', `${policyHits.length} matches from ${opts.pack?.name ?? 'your terms'}`);
    }
    found.push(...policyHits);

    let aiScan: ShieldResult['aiScan'] = 'skipped_disabled';
    if (opts.aiScan && this.config.aiScanEnabled) {
      const status = await this.deviceStatus();
      if (status !== 'available') {
        aiScan = 'skipped_unavailable';
        this.log(
          'Contextual AI scan',
          'local_rules',
          'Gemini Nano is not available here, so the contextual scan was skipped. Raw text is never sent to the cloud for scanning.',
        );
      } else {
        try {
          const aiHits = await this.aiScan(text);
          found.push(...aiHits);
          aiScan = 'on_device';
          this.stats.onDeviceCalls++;
          this.log('Contextual AI scan', 'on_device', `Gemini Nano found ${aiHits.length} names, places, health details...`);
        } catch (err) {
          aiScan = 'failed';
          this.log('Contextual AI scan', 'on_device', `On-device scan failed: ${(err as Error).message}`);
        }
      }
    }

    const entities = mergeEntities(found);
    const { redacted, vault } = tokenize(text, entities, opts.vault);
    this.stats.protectedItems += entities.length;
    this.log('Tokenize', 'local_rules', `${entities.length} values replaced with placeholders; vault stays on this device`);
    return { original: text, redacted, entities, vault, aiScan };
  }

  private async aiScan(text: string): Promise<Entity[]> {
    const model = this.scanModel();
    const out: Entity[] = [];
    for (const c of chunks(text, this.config.scanChunkChars)) {
      const res = await model.generateContent(scanPrompt(c.text));
      if (res.response.inferenceSource && res.response.inferenceSource !== 'on_device') {
        // Defensive: ONLY_ON_DEVICE should never do this.
        throw new Error('Scan did not run on-device; discarding.');
      }
      const raw = res.response.text();
      let parsed: { entities?: { text: string; type: EntityType }[] } = {};
      try {
        parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
      } catch {
        continue;
      }
      const seen = new Set<string>();
      for (const e of parsed.entities ?? []) {
        if (!e?.text || typeof e.text !== 'string') continue;
        const k = e.text.toLowerCase();
        if (seen.has(k) || /^\[[A-Z_]+_\d+\]$/.test(e.text.trim())) continue;
        seen.add(k);
        const type = AI_TYPES.includes(e.type) ? e.type : 'CUSTOM';
        // Hallucination guard: only keep values that literally exist in the chunk.
        for (const hit of findAll(c.text, e.text, type, 'ai')) {
          out.push({ ...hit, start: hit.start + c.offset, end: hit.end + c.offset });
        }
      }
    }
    return out;
  }

  /** Step 2: ask AI for help on the redacted text. Hybrid: on-device or cloud, chosen per request. */
  async assist(args: {
    redacted: string;
    vault: Record<string, string>;
    task: TaskKind;
    instruction: string;
    preference: 'auto' | 'device' | 'cloud';
    onChunk?: (partial: string) => void;
  }) {
    const prompt = assistPrompt(args.task, args.instruction, args.redacted);

    // Leak guard: nothing recognisable as sensitive may be in a payload that could reach the cloud.
    const leaks = [...findVaultLeaks(prompt, args.vault), ...detectPatterns(args.instruction + '\n' + args.redacted).map((e) => e.text)];
    if (leaks.length) {
      this.stats.blockedLeaks += leaks.length;
      this.log('Leak guard', 'local_rules', `Blocked request: ${leaks.length} sensitive value(s) found in payload`);
      throw new LeakBlockedError(leaks);
    }

    const deviceReady = (await this.deviceStatus()) === 'available';
    const decision = route(
      {
        task: args.task,
        chars: args.redacted.length,
        online: navigator.onLine,
        deviceReady,
        userPreference: args.preference,
      },
      this.config,
    );

    this.log(
      'Request sent',
      decision.mode === InferenceMode.ONLY_ON_DEVICE ? 'on_device' : 'local_rules',
      `${args.task}: ${decision.reason} Cloud model if used: ${decision.model}.`,
    );
    const restore = (t: string) => tidyUnknownPlaceholders(rehydrate(t, args.vault), args.vault);
    let used = decision;
    let fellBack = false;
    let text = '';
    let final: Awaited<Awaited<ReturnType<GenerativeModel['generateContentStream']>>['response']>;
    try {
      ({ text, final } = await this.runStream(used, prompt, restore, args.onChunk, this.heavyTimeout(used) || this.lightTimeout(used)));
    } catch (err) {
      // The larger cloud model can be slow or overloaded. Fall back to the lighter
      // cloud model (Remote Config: cloud_model) instead of leaving the user waiting.
      if (used.mode === InferenceMode.ONLY_ON_DEVICE || used.model === this.config.cloudModel) {
        this.log('Assist failed', 'local_rules', `${used.model}: ${(err as Error).message}`);
        throw err;
      }
      this.log('Fallback', 'local_rules', `${used.model} did not respond (${(err as Error).message}); retrying with ${this.config.cloudModel}. Still redacted text only.`);
      used = { ...used, model: this.config.cloudModel, reason: `${used.reason} Fell back to ${this.config.cloudModel} because ${decision.model} did not respond in time.` };
      fellBack = true;
      ({ text, final } = await this.runStream(used, prompt, restore, args.onChunk, this.lightTimeout(used)));
    }
    const source = (final.inferenceSource ?? 'in_cloud') as 'on_device' | 'in_cloud';
    if (source === 'on_device') this.stats.onDeviceCalls++;
    else this.stats.cloudCalls++;
    this.log(
      `Assist: ${args.task}`,
      source,
      used.reason + (source === 'in_cloud' ? ` Model: ${used.model}.` : ' Model: Gemini Nano.'),
      source === 'in_cloud' ? prompt : undefined,
    );
    const rehydrated = restore(text);
    this.log('Restore', 'local_rules', 'Real values put back into the answer on this device');
    return { text, rehydrated, source, decision: used, fellBack };
  }

  /** Time limit for the *first* streamed chunk from the larger cloud model; 0 = no limit. */
  private heavyTimeout(d: RouteDecision) {
    return d.mode !== InferenceMode.ONLY_ON_DEVICE && d.model !== this.config.cloudModel ? this.config.cloudHeavyTimeoutMs : 0;
  }

  /** Safety net for the fallback model too, so a request never hangs for minutes. */
  private lightTimeout(d: RouteDecision) {
    return d.mode === InferenceMode.ONLY_ON_DEVICE ? 0 : Math.max(30000, this.config.cloudHeavyTimeoutMs * 2);
  }

  private async runStream(
    d: RouteDecision,
    prompt: string,
    restore: (t: string) => string,
    onChunk: ((partial: string) => void) | undefined,
    stallTimeoutMs: number,
  ) {
    // stallTimeoutMs applies to the first chunk AND to every gap between chunks,
    // so a model that starts answering and then stalls is also caught.
    const limit = <T>(p: Promise<T>) => (stallTimeoutMs > 0 ? withTimeout(p, stallTimeoutMs) : p);
    const model = this.assistModel(d);
    const result = await limit(model.generateContentStream(prompt));
    const it = result.stream[Symbol.asyncIterator]();
    let text = '';
    for (let step = await limit(it.next()); !step.done; step = await limit(it.next())) {
      text += step.value.text();
      onChunk?.(restore(text));
    }
    const final = await limit(result.response);
    return { text, final };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no response after ${Math.round(ms / 1000)}s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
