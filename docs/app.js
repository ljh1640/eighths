// Eighths web app — thin UI over the same core modules the CLI and tests use.
// Live runs call Nebius Token Factory (and optionally Tavily) straight from
// this browser with the visitor's own key; there is no backend of ours.

import { runBreakdown } from './core/agent.js';
import { NebiusProvider } from './core/provider.js';
import { buildSchedule, whatIf, specialUnits, stripColor } from './core/schedule.js';
import { toCSV, toMarkdown, toJSON } from './core/report.js';
import { researchLocations } from './core/tavily.js';
import { MODEL_DEFAULT, ELEMENT_FIELDS, ELEMENT_LABELS } from './core/schema.js';
import { formatEighths } from './core/layout.js';
import { pdfToPages } from './pdf-layout.js';

const $ = (id) => document.getElementById(id);
const state = { result: null, thumbs: [], maxEighths: 32, busy: false, sourceLabel: '' };

// ---------------------------------------------------------------------------
// Tiny DOM helper
// ---------------------------------------------------------------------------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style') el.setAttribute('style', v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------------------
// Settings (localStorage, this browser only)
// ---------------------------------------------------------------------------
const SETTINGS_KEY = 'eighths.settings.v1';
const DEFAULT_SETTINGS = { nebiusKey: '', tavilyKey: '', modelId: MODEL_DEFAULT, city: 'Gimhae' };

function loadSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
let settings = loadSettings();

function syncSettingsForm() {
  $('nebiusKey').value = settings.nebiusKey || '';
  $('tavilyKey').value = settings.tavilyKey || '';
  $('modelId').value = settings.modelId || MODEL_DEFAULT;
  $('city').value = settings.city || '';
}

// ---------------------------------------------------------------------------
// Status line
// ---------------------------------------------------------------------------
function setStatus(kind, text) {
  const box = $('status');
  if (!text) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.className = `status ${kind || ''}`;
  box.innerHTML = `<div>${text}</div>`;
}

function liveTraceList() {
  const box = $('status');
  const ol = h('ol', { class: 'live-trace' });
  box.append(ol);
  return (line) => {
    ol.append(h('li', { text: line }));
    ol.scrollTop = ol.scrollHeight;
  };
}

// ---------------------------------------------------------------------------
// Demo run
// ---------------------------------------------------------------------------
async function loadDemo() {
  if (state.busy) return;
  setStatus('working', 'Loading the sample breakdown…');
  try {
    const res = await fetch('demo/run.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`demo/run.json is not there yet (${res.status})`);
    const result = await res.json();
    state.thumbs = result.pages.map((_, i) => `demo/pages/page-${String(i + 1).padStart(2, '0')}.jpg`);
    state.sourceLabel = 'sample run · The Last Bus Home';
    renderAll(result);
    setStatus('', '');
  } catch (err) {
    setStatus('error', `Could not load the sample run: ${esc(err.message)}. You can still run your own script with a Nebius API key.`);
  }
}

async function handleFile(file) {
  if (state.busy) return;
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    setStatus('error', 'Please choose a PDF screenplay.');
    return;
  }
  if (!settings.nebiusKey) {
    $('settingsPanel').hidden = false;
    syncSettingsForm();
    setStatus('error', 'A live run needs a Nebius Token Factory API key. Paste it under <strong>API keys</strong> (it is kept only in this browser), save, then choose the PDF again.');
    $('nebiusKey').focus();
    return;
  }
  state.busy = true;
  document.querySelectorAll('.btn').forEach((b) => (b.disabled = true));
  try {
    setStatus('working', `Reading <strong>${esc(file.name)}</strong> in the browser (pdf.js) — rendering pages and text geometry…`);
    const { layout, thumbs } = await pdfToPages(await file.arrayBuffer());
    state.thumbs = thumbs;
    state.sourceLabel = file.name;
    const provider = new NebiusProvider({ apiKey: settings.nebiusKey, model: settings.modelId || MODEL_DEFAULT });
    setStatus('working', `Running the breakdown agent on ${layout.pages.length} page(s) with <span class="mono">${esc(settings.modelId || MODEL_DEFAULT)}</span> via Nebius Token Factory…`);
    const log = liveTraceList();
    const result = await runBreakdown({
      layout,
      pageImages: thumbs,
      provider,
      model: settings.modelId || MODEL_DEFAULT,
      sourceName: file.name,
      onEvent: (e) => log(`[${e.step}${e.page ? ' p' + e.page : ''}] ${e.detail ?? ''}`),
    });
    if (settings.tavilyKey) {
      try {
        log('[tavily] researching locations…');
        result.locationIntel = await researchLocations({
          locations: result.locations.map((l) => l.location),
          city: settings.city || '',
          apiKey: settings.tavilyKey,
          onEvent: (e) => log(`[tavily] ${e.location} — ${e.detail}`),
        });
      } catch (err) {
        log(`[tavily] skipped: ${err.message}`);
      }
    }
    renderAll(result);
    setStatus('ok', `Breakdown ready: ${result.scenes.length} scenes, ${formatEighths(result.meta.totalEighths)} pages, ${result.usage.requests} model request(s).`);
  } catch (err) {
    const msg = err?.code === 'auth_error'
      ? 'Nebius Token Factory rejected the API key (401). Check the key under API keys.'
      : err?.message || String(err);
    setStatus('error', `Run failed: ${esc(msg)}`);
  } finally {
    state.busy = false;
    document.querySelectorAll('.btn').forEach((b) => (b.disabled = false));
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function renderAll(result) {
  state.result = result;
  state.maxEighths = 32;
  $('maxEighthsSelect').value = '32';
  for (const id of ['overview', 'breakdown', 'schedule', 'checks', 'export']) $(id).hidden = false;
  $('locations').hidden = false;
  document.querySelectorAll('.topnav a').forEach((a) => a.classList.remove('disabled'));
  renderOverview(result);
  renderBreakdown(result);
  renderSchedule(result);
  renderChecks(result);
  renderLocations(result);
  const top = $('overview').getBoundingClientRect().top + window.scrollY - 66;
  window.scrollTo(0, Math.max(0, top));
}

function renderOverview(result) {
  const m = result.meta;
  const sched = buildSchedule(result.scenes, { maxEighthsPerDay: state.maxEighths });
  $('ovEyebrow').textContent = `${state.sourceLabel} · read with ${m.model} on ${m.provider}`;
  $('ovTitle').textContent = m.source.replace(/\.pdf$/i, '').replace(/[-_]+/g, ' ');  $('ovMeta').innerHTML = `${m.pageCount} pages · ${m.sceneCount} scenes · created ${new Date(m.createdAt).toLocaleString()}<br>${result.usage.requests} model request(s) · ${result.usage.prompt_tokens.toLocaleString()} in / ${result.usage.completion_tokens.toLocaleString()} out tokens${result.usage.costUSD != null ? ` · ~$${result.usage.costUSD.toFixed(4)}` : ''}`;

  const metrics = [
    ['Scenes', String(result.scenes.length), `${result.locations.length} locations`],
    ['Length', formatEighths(m.totalEighths), `${(m.totalEighths / 8).toFixed(2)} pages`],
    ['Cast', String(result.castSummary.length), 'named characters'],
    ['Shoot days', String(sched.dayCount), `at ${state.maxEighths}/8 per day`],
    ['Company moves', String(sched.totalCompanyMoves), 'in stripboard order'],
    ['Checks', `${result.checks.filter((c) => c.status === 'pass').length}/${result.checks.length}`, 'passed in code'],
  ];
  $('metrics').innerHTML = metrics.map(([label, value, sub]) => `<div class="metric"><div class="m-value">${esc(value)}</div><div class="m-label">${esc(label)}</div><div class="m-sub">${esc(sub)}</div></div>`).join('');
  $('checksStrip').innerHTML = result.checks.map((c) => `<span class="check-pill ${c.status}"><span class="dot"></span>${esc(c.label)}</span>`).join('');
}

function chip(text, cls = '') {
  return h('span', { class: `chip ${cls}`, text });
}

function castChip(member) {
  const label = member.tags?.length ? `${member.name} (${member.tags.join(' ')})` : member.name;
  return chip(label + (member.speaking ? ' • speaks' : ''), 'cast');
}

function renderBreakdown(result) {
  $('breakdownNote').textContent = `${result.scenes.length} scenes · click a scene for every element and its page`;
  const list = $('sceneList');
  list.innerHTML = '';
  for (const s of result.scenes) {
    const cast = s.cast || [];
    const topChips = [
      ...cast.slice(0, 2).map(castChip),
      ...(cast.length > 2 ? [chip(`+${cast.length - 2} cast`)] : []),
    ];

    const groups = [];
    if (cast.length) groups.push(elGroup(ELEMENT_LABELS.cast, cast.map(castChip)));
    for (const f of ELEMENT_FIELDS) {
      if (f === 'cast') continue;
      if (s[f]?.length) groups.push(elGroup(ELEMENT_LABELS[f], s[f].map((x) => chip(x))));
    }
    if (!groups.length) groups.push(h('p', { class: 'muted small', text: 'No specific elements were listed for this scene.' }));

    const thumbSrc = state.thumbs[s.pageIndex] || null;
    const side = h('div', { class: 'scene-side' },
      thumbSrc ? h('img', { class: 'scene-thumb', src: thumbSrc, alt: `Page ${s.page} of the screenplay`, loading: 'lazy' }) : null,
      h('div', { class: 'meta-line' }, `Page ${s.page} · line L${s.lineNumber}`),
      h('div', { class: 'meta-line' }, `Measured start ${formatEighths(s.startEighth)} · ${formatEighths(s.eighths)} long`),
      s.recoveredLine ? h('div', { class: 'meta-line', text: 'Heading line anchored from layout text (model line number was off).' }) : null,
    );

    const body = h('div', { class: 'scene-body' },
      h('div', {},
        h('div', { class: 'el-grid' }, groups),
        s.notes ? h('p', { class: 'small' }, h('strong', { text: 'Notes: ' }), s.notes) : null,
        s.evidence ? h('p', { class: 'small evidence' }, h('strong', { text: 'Evidence from the page: ' }), `“${s.evidence}”`) : null,
      ),
      side,
    );

    const details = h('details', { class: 'scene' },
      h('summary', {},
        h('span', { class: 'scene-no', text: `#${s.sceneNumber ?? s.id}` }),
        h('span', { class: 'scene-head', text: s.heading }),
        h('span', { class: 'scene-synopsis', text: s.synopsis || '' }),
        h('span', { class: 'scene-eighths', text: formatEighths(s.eighths) }),
        h('span', { class: 'scene-chips' }, topChips),
      ),
      body,
    );
    list.append(details);
  }
}

function elGroup(title, chips) {
  return h('div', { class: 'el-group' }, h('div', { class: 'el-title', text: title }), h('div', { class: 'el-chips' }, chips));
}

function renderSchedule(result) {
  const schedule = buildSchedule(result.scenes, { maxEighthsPerDay: state.maxEighths });
  const byId = new Map(result.scenes.map((s) => [s.id, s]));
  const root = $('scheduleBody');
  root.innerHTML = '';

  root.append(
    h('div', { class: 'sched-summary' },
      h('div', { class: 'sched-stat' }, h('b', { text: String(schedule.dayCount) }), 'shoot day(s)'),
      h('div', { class: 'sched-stat' }, h('b', { text: formatEighths(schedule.totalEighths) }), 'pages total'),
      h('div', { class: 'sched-stat' }, h('b', { text: formatEighths(Math.round(schedule.averageEighthsPerDay)) }), 'avg / day'),
      h('div', { class: 'sched-stat' }, h('b', { text: String(schedule.totalCompanyMoves) }), 'company move(s)'),
      h('div', { class: 'sched-stat' }, h('b', { text: String(schedule.days.reduce((a, d) => a + d.strips.length, 0)) }), 'strips placed'),
    ),
    h('div', { class: 'legend' },
      h('span', {}, h('i', { style: 'background:var(--int-day)' }), 'INT · DAY'),
      h('span', {}, h('i', { style: 'background:var(--int-night)' }), 'INT · NIGHT'),
      h('span', {}, h('i', { style: 'background:var(--ext-day)' }), 'EXT · DAY'),
      h('span', {}, h('i', { style: 'background:var(--ext-night)' }), 'EXT · NIGHT'),
      h('span', {}, h('i', { style: 'background:var(--split)' }), 'INT/EXT'),
    ),
  );

  const days = h('div', { class: 'days' });
  for (const d of schedule.days) {
    const strips = h('div', { class: 'strips' });
    for (const id of d.strips) {
      const s = byId.get(id);
      strips.append(
        h('div', { class: `strip ${stripColor(s)}` },
          h('span', { class: 's-no', text: `${s.sceneNumber ?? s.id}.` }),
          h('span', { class: 's-main' }, h('span', { class: 's-head', text: s.heading }), h('span', { class: 's-sub', text: s.synopsis || '' })),
          h('span', { class: 's-e', text: formatEighths(s.eighths) }),
        ),
      );
    }
    const pct = Math.round(d.utilization * 100);
    days.append(
      h('div', { class: 'day' },
        h('div', { class: 'day-head' }, h('h3', { text: `Day ${d.day}` }), h('span', { class: 'day-eighths', text: `${formatEighths(d.eighths)} · ${pct}%` })),
        h('div', { class: `util-bar ${pct >= 95 ? 'high' : ''}` }, h('span', { style: `width:${Math.min(100, pct)}%` })),
        h('div', { class: 'day-meta', text: `${d.locations.join(' · ')}${d.companyMoves ? ` — ${d.companyMoves} move(s)` : ''}` }),
        strips,
        d.warnings.length ? h('ul', { class: 'day-warnings' }, d.warnings.map((w) => h('li', { text: w }))) : null,
      ),
    );
  }
  root.append(days);

  // Cast days + what-if
  const castRows = schedule.castDays.map((c) => {
    const sc = result.castSummary.find((x) => x.name === c.name);
    return h('tr', {},
      h('td', { text: c.name }),
      h('td', {}, c.days.map((d) => h('span', { class: 'day-pill', text: `D${d}` }))),
      h('td', { text: sc ? sc.scenes.join(', ') : '' }),
    );
  });
  const castTable = h('table', { class: 'simple' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Cast' }), h('th', { text: 'Shoot days' }), h('th', { text: 'Scenes' }))),
    h('tbody', {}, castRows),
  );

  const whatRows = whatIf(result.scenes).map((w) => {
    const active = w.maxEighthsPerDay === state.maxEighths;
    return h('tr', { style: active ? 'font-weight:700' : '' },
      h('td', { text: `${w.maxEighthsPerDay}/8 (${w.pagesPerDay} pages)` }),
      h('td', { text: `${w.dayCount} day${w.dayCount === 1 ? '' : 's'}` }),
    );
  });
  const whatTable = h('table', { class: 'simple' },
    h('thead', {}, h('tr', {}, h('th', { text: 'Max per shoot day' }), h('th', { text: 'Shoot days' }))),
    h('tbody', {}, whatRows),
  );

  const su = specialUnits(result.scenes);
  const suItems = Object.entries(su).filter(([, arr]) => arr.length).map(([f, arr]) =>
    h('li', {}, h('strong', { text: `${ELEMENT_LABELS[f]}: ` }), arr.map((a) => `scene ${a.scene} (${a.items.join(', ')})`).join(' · ')),
  );

  root.append(
    h('div', { class: 'two-col' },
      h('div', { class: 'subpanel' }, h('h3', { text: 'Cast days' }), castTable),
      h('div', { class: 'subpanel' },
        h('h3', { text: 'What if the day is shorter or longer?' }), whatTable,
        suItems.length ? h('div', { style: 'margin-top:14px' }, h('h3', { text: 'Special units to plan' }), h('ul', { class: 'small', style: 'margin:0;padding-left:18px' }, suItems)) : null,
      ),
    ),
  );
}

function renderChecks(result) {
  const root = $('checkList');
  root.innerHTML = '';
  for (const c of result.checks) {
    root.append(
      h('div', { class: `check-card ${c.status}` },
        h('div', { class: 'c-head' }, h('span', { class: 'c-status', text: c.status }), c.label),
        h('p', { text: c.detail }),
      ),
    );
  }
  $('traceCount').textContent = `· ${result.trace.length} step(s)`;
  const table = $('traceTable');
  table.innerHTML = '';
  table.append(
    h('thead', {}, h('tr', {}, h('th', { text: 'Step' }), h('th', { text: 'Page' }), h('th', { text: 'Status' }), h('th', { text: 'Detail' }))),
  );
  const tbody = h('tbody');
  for (const e of result.trace) {
    tbody.append(
      h('tr', {},
        h('td', { class: 'step', text: e.step }),
        h('td', { text: e.page ?? '' }),
        h('td', { class: `t-${e.status}`, text: e.status }),
        h('td', { text: e.detail ?? '' }),
      ),
    );
  }
  table.append(tbody);
}

function renderLocations(result) {
  const root = $('locationList');
  root.innerHTML = '';
  const intel = result.locationIntel;
  if (!intel || !intel.queries?.length) {
    root.append(h('p', { class: 'muted', text: 'This run has no Tavily research. Add a Tavily API key under API keys and run your script again to get one sourced search per location.' }));
    return;
  }
  for (const q of intel.queries) {
    const card = h('div', { class: 'loc-card' },
      h('h3', { text: q.location }),
      h('div', { class: 'loc-query', text: `Tavily search: ${q.query}` }),
    );
    if (q.error) card.append(h('p', { class: 'small', style: 'color:var(--bad)', text: `Search failed: ${q.error}` }));
    else if (!q.results.length) card.append(h('p', { class: 'muted small', text: 'No results.' }));
    else {
      const ul = h('ul');
      for (const r of q.results) {
        ul.append(h('li', {}, h('a', { href: r.url, target: '_blank', rel: 'noopener', text: r.title || r.url }), h('p', { text: r.content })));
      }
      card.append(ul);
    }
    root.append(card);
  }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
function init() {
  syncSettingsForm();

  $('settingsBtn').addEventListener('click', () => {
    const panel = $('settingsPanel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      syncSettingsForm();
      panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
  $('closeSettingsBtn').addEventListener('click', () => ($('settingsPanel').hidden = true));
  $('saveSettingsBtn').addEventListener('click', () => {
    settings = {
      nebiusKey: $('nebiusKey').value.trim(),
      tavilyKey: $('tavilyKey').value.trim(),
      modelId: $('modelId').value.trim() || MODEL_DEFAULT,
      city: $('city').value.trim(),
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    $('settingsSaved').hidden = false;
    setTimeout(() => ($('settingsSaved').hidden = true), 2500);
    $('settingsPanel').hidden = true;
  });
  $('clearSettingsBtn').addEventListener('click', () => {
    localStorage.removeItem(SETTINGS_KEY);
    settings = { ...DEFAULT_SETTINGS };
    syncSettingsForm();
    setStatus('ok', 'Saved keys were removed from this browser.');
  });

  const dz = $('dropzone');
  const fi = $('fileInput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') fi.click();
  });
  fi.addEventListener('change', () => {
    const f = fi.files?.[0];
    fi.value = '';
    if (f) handleFile(f);
  });
  for (const ev of ['dragenter', 'dragover']) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add('drag');
    });
  }
  for (const ev of ['dragleave', 'drop']) {
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove('drag');
    });
  }
  dz.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handleFile(f);
  });

  $('loadDemoBtn').addEventListener('click', loadDemo);

  $('maxEighthsSelect').addEventListener('change', (e) => {
    state.maxEighths = Number(e.target.value) || 32;
    if (state.result) {
      renderOverview(state.result);
      renderSchedule(state.result);
    }
  });

  $('dlCsv').addEventListener('click', () => state.result && download('breakdown.csv', toCSV(state.result), 'text/csv;charset=utf-8'));
  $('dlJson').addEventListener('click', () => state.result && download('run.json', toJSON(state.result), 'application/json'));
  $('dlMd').addEventListener('click', () => state.result && download('report.md', toMarkdown(state.result), 'text/markdown;charset=utf-8'));

  // Deep link: index.html?demo=1 opens the sample breakdown right away.
  if (new URLSearchParams(location.search).has('demo')) loadDemo();
}

document.addEventListener('DOMContentLoaded', init);
