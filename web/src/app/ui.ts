import { loadConfig } from '../core/config';
import { LeakBlockedError, ShieldEngine, type DeviceStatus } from '../core/engine';
import { initFirebase } from '../core/firebase';
import { cachedPack, clearPack, joinPack, type PolicyPack } from '../core/policy';
import type { TaskKind } from '../core/router';
import { ENTITY_LABELS, type Entity, type LedgerEntry, type ShieldResult } from '../core/types';
import { rehydrate, tokenize } from '../core/vault';
import type { Host } from './host';
import { SAMPLE_TEXT } from './sample';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const WHERE: Record<LedgerEntry['ranOn'], { label: string; cls: string; icon: string }> = {
  on_device: { label: 'On-device · Gemini Nano', cls: 'dev', icon: '◆' },
  in_cloud: { label: 'Cloud · redacted only', cls: 'cloud', icon: '☁' },
  local_rules: { label: 'Local rules', cls: 'local', icon: '▣' },
};

export async function mountApp(root: HTMLElement, host: Host) {
  root.innerHTML = template(host);
  const $ = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector(sel) as T;

  const state = {
    result: null as ShieldResult | null,
    excluded: new Set<number>(),
    vault: await host.loadVault(),
    pack: cachedPack() as PolicyPack | null,
    task: 'reply' as TaskKind,
    pref: 'auto' as 'auto' | 'device' | 'cloud',
    device: 'unsupported' as DeviceStatus,
    ledger: [] as LedgerEntry[],
  };

  let engine: ShieldEngine | null = null;
  let fb: ReturnType<typeof initFirebase> | null = null;
  try {
    fb = initFirebase();
    const { config, source } = await loadConfig(fb.app);
    engine = new ShieldEngine(fb.ai, config, (e) => {
      state.ledger.unshift(e);
      renderLedger();
      renderStats();
    });
    $('#cfg-chip').textContent = source === 'remote' ? 'Remote Config: live' : 'Config: defaults';
  } catch (err) {
    toast((err as Error).message, true);
  }

  // ---------- status ----------
  async function refreshDevice() {
    if (!engine) return;
    state.device = await engine.deviceStatus();
    const chip = $('#device-chip');
    const btn = $<HTMLButtonElement>('#device-btn');
    const map: Record<DeviceStatus, [string, string]> = {
      available: ['Gemini Nano ready', 'ok'],
      downloadable: ['Gemini Nano: not downloaded', 'warn'],
      downloading: ['Gemini Nano downloading…', 'warn'],
      unavailable: ['On-device AI unavailable: cloud fallback', 'off'],
      unsupported: ['No on-device AI in this browser: cloud fallback', 'off'],
    };
    const [label, cls] = map[state.device];
    chip.textContent = label;
    chip.className = `chip ${cls}`;
    btn.hidden = !(state.device === 'downloadable' || state.device === 'downloading');
  }
  function refreshNet() {
    const c = $('#net-chip');
    c.textContent = navigator.onLine ? 'Online' : 'Offline';
    c.className = `chip ${navigator.onLine ? 'ok' : 'warn'}`;
  }
  function refreshPack() {
    $('#pack-chip').textContent = state.pack ? `Policy: ${state.pack.name}` : 'No policy pack';
    $('#pack-leave').hidden = !state.pack;
  }
  window.addEventListener('online', refreshNet);
  window.addEventListener('offline', refreshNet);
  refreshNet();
  refreshPack();
  refreshDevice();

  $('#device-btn').addEventListener('click', async () => {
    if (!engine) return;
    const btn = $<HTMLButtonElement>('#device-btn');
    btn.disabled = true;
    try {
      await engine.prepareDevice((p) => {
        $('#device-chip').textContent = `Downloading Gemini Nano ${Math.round(p * 100)}%`;
      });
      toast('Gemini Nano is ready. Detection now runs fully on this device.');
    } catch (err) {
      toast(`Could not enable on-device AI: ${(err as Error).message}`, true);
    } finally {
      btn.disabled = false;
      refreshDevice();
    }
  });

  // ---------- policy packs ----------
  $('#pack-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!fb) return;
    const code = $<HTMLInputElement>('#pack-code').value;
    if (!code.trim()) return;
    try {
      state.pack = await joinPack(fb.app, code);
      toast(`Joined policy pack "${state.pack.name}" (${state.pack.terms.length} terms)`);
      refreshPack();
    } catch (err) {
      toast((err as Error).message, true);
    }
  });
  $('#pack-leave').addEventListener('click', () => {
    clearPack();
    state.pack = null;
    refreshPack();
  });

  // ---------- step 1: shield ----------
  const input = $<HTMLTextAreaElement>('#input');
  $('#sample-btn').addEventListener('click', () => {
    input.value = SAMPLE_TEXT;
    $<HTMLInputElement>('#terms').value = 'Project Bluebird';
  });
  if (host.getPageSelection) {
    $('#grab-btn').addEventListener('click', async () => {
      const t = await host.getPageSelection!();
      if (t) input.value = t;
      else toast('Select some text on the page first.', true);
    });
  }
  host.onIncomingText?.((t) => {
    input.value = t;
    runShield();
  });

  $('#shield-btn').addEventListener('click', runShield);

  async function runShield() {
    if (!engine) return;
    const text = input.value;
    if (!text.trim()) return toast('Paste some text first.', true);
    const btn = $<HTMLButtonElement>('#shield-btn');
    btn.disabled = true;
    btn.textContent = 'Scanning on this device…';
    try {
      const terms = $<HTMLInputElement>('#terms')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      state.result = await engine.shield(text, {
        aiScan: $<HTMLInputElement>('#ai-scan').checked,
        pack: state.pack,
        customTerms: terms,
        vault: state.vault,
      });
      state.excluded.clear();
      state.vault = state.result.vault;
      await host.saveVault(state.vault);
      renderResult();
      $('#step2').classList.remove('locked');
      $('#step3').classList.remove('locked');
      $('#step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      toast((err as Error).message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Shield it';
      refreshDevice();
    }
  }

  function activeEntities(): Entity[] {
    return state.result ? state.result.entities.filter((_, i) => !state.excluded.has(i)) : [];
  }

  function retokenize() {
    if (!state.result) return;
    const { redacted, vault } = tokenize(state.result.original, activeEntities(), state.vault);
    state.result.redacted = redacted;
    state.vault = vault;
    host.saveVault(vault);
  }

  function renderResult() {
    const r = state.result;
    if (!r) return;
    // highlighted original
    let html = '';
    let cur = 0;
    r.entities.forEach((e, i) => {
      html += esc(r.original.slice(cur, e.start));
      const off = state.excluded.has(i);
      html += `<mark class="ent t-${e.type} ${off ? 'off' : ''}" data-i="${i}" title="${ENTITY_LABELS[e.type]} · found by ${
        e.source === 'ai' ? 'Gemini Nano (on-device)' : e.source === 'policy' ? 'policy pack' : 'pattern rules'
      }. Click to ${off ? 'protect' : 'allow'}.">${esc(r.original.slice(e.start, e.end))}</mark>`;
      cur = e.end;
    });
    html += esc(r.original.slice(cur));
    $('#highlighted').innerHTML = html;
    $('#redacted').textContent = r.redacted;

    const counts = new Map<string, number>();
    activeEntities().forEach((e) => counts.set(e.type, (counts.get(e.type) ?? 0) + 1));
    $('#entity-summary').innerHTML =
      [...counts.entries()]
        .map(([t, n]) => `<span class="pill t-${t}">${ENTITY_LABELS[t as Entity['type']]} <b>${n}</b></span>`)
        .join('') || '<span class="muted">Nothing sensitive found.</span>';

    const scanNote: Record<ShieldResult['aiScan'], string> = {
      on_device: '◆ Contextual scan ran on-device with Gemini Nano.',
      skipped_unavailable:
        '▣ Gemini Nano is not available here, so only pattern and policy rules ran. Raw text was still never sent anywhere.',
      skipped_disabled: '▣ Contextual AI scan is off. Pattern and policy rules only.',
      failed: '⚠ On-device scan failed; pattern and policy rules were applied.',
    };
    $('#scan-note').textContent = scanNote[r.aiScan];
    $('#scan-note').className = `note ${r.aiScan === 'on_device' ? '' : 'warn'}`;
    $('#names-warning').hidden = r.aiScan === 'on_device';
  }

  $('#highlighted').addEventListener('click', (ev) => {
    const m = (ev.target as HTMLElement).closest('mark.ent') as HTMLElement | null;
    if (!m) return;
    const i = Number(m.dataset.i);
    if (state.excluded.has(i)) state.excluded.delete(i);
    else state.excluded.add(i);
    retokenize();
    renderResult();
  });

  $('#copy-redacted').addEventListener('click', () => copy(state.result?.redacted ?? ''));
  if (host.insertIntoPage) {
    $('#insert-redacted').addEventListener('click', async () => {
      const ok = await host.insertIntoPage!(state.result?.redacted ?? '');
      toast(ok ? 'Inserted the redacted text into the page.' : 'Click into a text box on the page first.', !ok);
    });
  }

  // ---------- step 3: assist ----------
  root.querySelectorAll<HTMLButtonElement>('[data-task]').forEach((b) =>
    b.addEventListener('click', () => {
      state.task = b.dataset.task as TaskKind;
      root.querySelectorAll('[data-task]').forEach((x) => x.classList.toggle('on', x === b));
      $('#custom-row').hidden = state.task !== 'custom';
    }),
  );
  root.querySelectorAll<HTMLButtonElement>('[data-pref]').forEach((b) =>
    b.addEventListener('click', () => {
      state.pref = b.dataset.pref as typeof state.pref;
      root.querySelectorAll('[data-pref]').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );

  $('#assist-btn').addEventListener('click', async () => {
    if (!engine || !state.result) return;
    const btn = $<HTMLButtonElement>('#assist-btn');
    btn.disabled = true;
    btn.textContent = 'Thinking…';
    const out = $('#answer');
    out.textContent = '';
    $('#answer-meta').innerHTML = '';
    try {
      const res = await engine.assist({
        redacted: state.result.redacted,
        vault: state.vault,
        task: state.task,
        instruction: $<HTMLInputElement>('#custom-instruction').value,
        preference: state.pref,
        onChunk: (p) => {
          out.textContent = p;
          $('#answer-card').hidden = false;
        },
      });
      out.textContent = res.rehydrated;
      const w = WHERE[res.source];
      $('#answer-meta').innerHTML = `<span class="badge ${w.cls}">${w.icon} ${
        res.source === 'on_device' ? 'Ran on-device · Gemini Nano' : `Ran in cloud · ${esc(res.decision.model)}`
      }</span><span class="muted">${esc(res.decision.reason)}</span>`;
      $('#answer-card').hidden = false;
    } catch (err) {
      if (err instanceof LeakBlockedError) {
        toast(`Leak guard blocked this request: it still contained ${err.leaks.length} sensitive value(s).`, true);
      } else {
        toast(`AI request failed: ${(err as Error).message}`, true);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ask AI safely';
    }
  });
  $('#copy-answer').addEventListener('click', () => copy($('#answer').textContent ?? ''));

  // ---------- restore outside answers ----------
  $('#restore-btn').addEventListener('click', () => {
    const src = $<HTMLTextAreaElement>('#restore-in').value;
    const outText = rehydrate(src, state.vault);
    $('#restore-out').textContent = outText;
    const n = Object.keys(state.vault).filter((k) => src.includes(k)).length;
    toast(n ? `Restored ${n} value(s) locally.` : 'No placeholders from this session found.', !n);
  });
  $('#copy-restored').addEventListener('click', () => copy($('#restore-out').textContent ?? ''));
  $('#forget-btn').addEventListener('click', async () => {
    state.vault = {};
    await host.saveVault({});
    toast('Vault cleared. Placeholders can no longer be restored.');
  });

  // ---------- ledger & stats ----------
  function renderLedger() {
    $('#ledger').innerHTML = state.ledger
      .map((e) => {
        const w = WHERE[e.ranOn];
        const t = new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        return `<li class="${w.cls}"><div class="lrow"><span class="badge ${w.cls}">${w.icon} ${w.label}</span><time>${t}</time></div>
          <b>${esc(e.step)}</b><p>${esc(e.detail)}</p>${
            e.sentToCloud
              ? `<details><summary>Exactly what left this device</summary><pre>${esc(e.sentToCloud)}</pre></details>`
              : ''
          }</li>`;
      })
      .join('');
  }
  function renderStats() {
    if (!engine) return;
    const s = engine.stats;
    const total = s.onDeviceCalls + s.cloudCalls;
    $('#stat-protected').textContent = String(s.protectedItems);
    $('#stat-device').textContent = total ? `${Math.round((s.onDeviceCalls / total) * 100)}%` : '–';
    $('#stat-cloud').textContent = String(s.cloudCalls);
    $('#stat-blocked').textContent = String(s.blockedLeaks);
  }

  function copy(t: string) {
    navigator.clipboard.writeText(t).then(
      () => toast('Copied'),
      () => toast('Copy failed', true),
    );
  }
  function toast(msg: string, bad = false) {
    const el = document.createElement('div');
    el.className = `toast ${bad ? 'bad' : ''}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }
}

function template(host: Host) {
  const ext = host.kind === 'extension';
  return `
<header class="top">
  <div class="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 4 7v8c0 7.5 5.1 13.4 12 15 6.9-1.6 12-7.5 12-15V7L16 2z" fill="currentColor"/><path d="M11 16.5l3.5 3.5L21.5 13" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <div><h1>Privacy Shield</h1><p>Use any AI without handing it your secrets.</p></div></div>
  <div class="chips">
    <span id="device-chip" class="chip">Checking on-device AI…</span>
    <button id="device-btn" class="mini" hidden>Enable on-device AI</button>
    <span id="net-chip" class="chip"></span>
    <span id="pack-chip" class="chip"></span>
    <span id="cfg-chip" class="chip subtle"></span>
  </div>
</header>

<section class="stats">
  <div><b id="stat-protected">0</b><span>values protected</span></div>
  <div><b id="stat-device">–</b><span>AI calls on-device</span></div>
  <div><b id="stat-cloud">0</b><span>cloud calls (redacted)</span></div>
  <div><b id="stat-blocked">0</b><span>leaks blocked</span></div>
</section>

<main class="${ext ? 'stack' : 'grid'}">
  <div class="col">
    <section class="card" id="step1">
      <h2><span class="num">1</span> Paste anything sensitive</h2>
      <textarea id="input" rows="${ext ? 8 : 12}" placeholder="An email, a support ticket, a contract, a log file…"></textarea>
      <div class="row">
        <button id="sample-btn" class="ghost">Try a sample</button>
        ${ext ? '<button id="grab-btn" class="ghost">Use page selection</button>' : ''}
        <label class="toggle"><input type="checkbox" id="ai-scan" checked> Contextual AI scan (on-device only)</label>
      </div>
      <label class="field">Always protect these terms <input id="terms" placeholder="e.g. Project Bluebird, Acme Corp"></label>
      <button id="shield-btn" class="primary">Shield it</button>
    </section>

    <section class="card locked" id="step2">
      <h2><span class="num">2</span> Review what gets protected</h2>
      <p id="scan-note" class="note"></p>
      <div id="entity-summary" class="pills"></div>
      <div class="pane-label">Your text: click a highlight to allow or protect it</div>
      <div id="highlighted" class="doc"></div>
      <div class="pane-label">Safe to share: this is all any cloud AI will ever see</div>
      <pre id="redacted" class="doc safe"></pre>
      <div class="row">
        <button id="copy-redacted" class="ghost">Copy safe text</button>
        ${ext ? '<button id="insert-redacted" class="ghost">Insert into page</button>' : ''}
      </div>
    </section>

    <section class="card locked" id="step3">
      <h2><span class="num">3</span> Ask AI safely</h2>
      <div class="seg">
        <button data-task="reply" class="on">Draft reply</button>
        <button data-task="rewrite">Rewrite</button>
        <button data-task="summarize">Summarize</button>
        <button data-task="explain">Explain</button>
        <button data-task="custom">Custom</button>
      </div>
      <label class="field" id="custom-row" hidden>Instruction <input id="custom-instruction" placeholder="e.g. Turn this into a Jira ticket"></label>
      <div class="seg small"><span>Run:</span>
        <button data-pref="auto" class="on">Smart route</button>
        <button data-pref="device">On-device first</button>
        <button data-pref="cloud">Cloud first</button>
      </div>
      <p id="names-warning" class="note warn" hidden>Without Gemini Nano, names and health details are not detected automatically. Add them to "Always protect these terms" in step 1 and shield again before asking a cloud model.</p>
      <button id="assist-btn" class="primary">Ask AI safely</button>
      <div id="answer-card" hidden>
        <div id="answer-meta" class="meta"></div>
        <div class="pane-label">Answer with real values restored on this device</div>
        <pre id="answer" class="doc"></pre>
        <button id="copy-answer" class="ghost">Copy answer</button>
      </div>
    </section>

    <section class="card">
      <h2><span class="num">↺</span> Restore an answer from any AI</h2>
      <p class="muted">Used the safe text in ChatGPT, Gemini or Claude? Paste the answer here and the real names come back. This happens locally.</p>
      <textarea id="restore-in" rows="4" placeholder="Paste an AI answer that contains [PERSON_1]-style placeholders"></textarea>
      <div class="row"><button id="restore-btn" class="primary slim">Restore</button><button id="forget-btn" class="ghost">Forget vault</button></div>
      <pre id="restore-out" class="doc"></pre>
      <button id="copy-restored" class="ghost">Copy</button>
    </section>
  </div>

  <aside class="col side">
    <section class="card">
      <h2>Privacy ledger</h2>
      <p class="muted">Every step, where it ran, and exactly what (if anything) left your device.</p>
      <ul id="ledger" class="ledger"></ul>
    </section>
    <section class="card">
      <h2>Team policy pack</h2>
      <p class="muted">Share redaction rules (client names, codenames) across a team. Only rules sync; your text never does.</p>
      <form id="pack-form" class="row"><input id="pack-code" placeholder="Pack code, e.g. demo"><button class="ghost">Join</button></form>
      <button id="pack-leave" class="ghost" hidden>Leave pack</button>
    </section>
  </aside>
</main>
<footer class="foot">Built with Firebase AI Logic hybrid inference: Gemini Nano on-device, Gemini in the cloud.</footer>`;
}
