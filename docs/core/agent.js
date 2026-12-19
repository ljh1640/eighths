// Eighths — the breakdown agent.
//
//   1. READ each screenplay page with the vision-language model
//      (nvidia/Nemotron-3.5-Super-VL on Nebius Token Factory).
//   2. ANCHOR the scenes the model found to the real numbered lines of the PDF
//      text layer, MEASURE their length on the eighth-page ruler in code.
//   3. CHECK the extraction with deterministic verifiers (missed headings,
//      missed character cues, cast names not in the text ...).
//   4. REPAIR: send the specific failures back to the model as a repair turn
//      (bounded), re-check, and keep the best attempt.
//   5. MERGE into one breakdown in document order and report what it did.

import { measureScenes, numberedLines, slugCandidates, pageHasSlug, pageGeometry } from './layout.js';
import { buildPageMessages, buildContinuationMessages, buildRepairMessages } from './prompts.js';
import {
  normalizeExtraction,
  normalizeContinuation,
  reconcileSlugLines,
  verifyPageExtraction,
  buildChecks,
} from './verify.js';
import { ParseError, estimateCostUSD } from './provider.js';
import { looksLikeCharacterCue, looksLikeSlug, cueName, cleanText, parseHeading, LIST_FIELDS, ELEMENT_FIELDS } from './schema.js';

export const DEFAULT_OPTIONS = {
  maxRepairAttempts: 2,
  temperature: null, // null = use the provider's default sampling (recommended for Nemotron 3.5 Super VL)
  maxTokens: 16384, // reasoning tokens share this budget with the JSON answer
  skipFrontMatter: true,
};

function nowISO() {
  return new Date().toISOString();
}

function lastHeadingBefore(layout, pageIndex) {
  const cands = slugCandidates(layout).filter((c) => c.pageIndex < pageIndex);
  return cands.length ? cleanText(cands[cands.length - 1].text) : null;
}

function mergeLists(a, b) {
  const out = [...a];
  for (const item of b) if (!out.includes(item)) out.push(item);
  return out;
}

function mergeContinuation(scene, cont) {
  if (!cont || !cont.continuing) return;
  const add = cont.add || {};
  if (add.cast?.length) {
    const map = new Map(scene.cast.map((c) => [c.name, c]));
    for (const m of add.cast) {
      const prev = map.get(m.name);
      if (prev) {
        prev.speaking = prev.speaking || m.speaking;
        prev.tags = [...new Set([...prev.tags, ...m.tags])];
      } else {
        map.set(m.name, m);
      }
    }
    scene.cast = [...map.values()];
  }
  for (const f of LIST_FIELDS) {
    if (add[f]?.length) scene[f] = mergeLists(scene[f], add[f]);
  }
  if (cont.notes) scene.notes = scene.notes ? `${scene.notes} ${cont.notes}` : cont.notes;
}

/**
 * @param {object} args
 * @param {object} args.layout          { pages: [{ width, height, lines: [{y,x,text}] }] }
 * @param {(string|null)[]} args.pageImages data URLs (one per page) or null
 * @param {{completeJSON: Function}} args.provider NebiusProvider or MockProvider
 * @param {(evt: object) => void} [args.onEvent]
 */
export async function runBreakdown({ layout, pageImages = [], provider, model = 'unknown', sourceName = 'screenplay.pdf', options = {}, onEvent }) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const pages = layout.pages;
  const trace = [];
  const pagesInfo = [];
  const sceneEntries = [];
  const continuations = [];
  const usage = { requests: 0, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, latencyMs: 0 };
  const unresolvedIssues = [];
  const repairStats = { pagesFirstTry: 0, pagesRepaired: 0, repairs: 0, unresolved: 0 };
  let cueCount = 0;

  const emit = (evt) => {
    const record = { ...evt, at: nowISO() };
    trace.push(record);
    try {
      onEvent?.(record);
    } catch {
      /* a listener must never break the run */
    }
  };

  const addUsage = (res) => {
    usage.requests += 1;
    usage.prompt_tokens += res.usage?.prompt_tokens ?? 0;
    usage.completion_tokens += res.usage?.completion_tokens ?? 0;
    usage.total_tokens += res.usage?.total_tokens ?? (res.usage?.prompt_tokens ?? 0) + (res.usage?.completion_tokens ?? 0);
    usage.latencyMs += res.latencyMs ?? 0;
  };

  emit({ step: 'start', status: 'info', detail: `Reading ${pages.length} page(s) with ${model}` });

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const pageNumber = pageIndex + 1;
    const image = pageImages[pageIndex] ?? null;
    const linesText = numberedLines(page);
    const hasSlug = pageHasSlug(layout, pageIndex);

    // Count dialogue cues on this page for the final self-check panel.
    const firstSlugIdx = page.lines.findIndex((l) => looksLikeSlug(l.text));
    const startScan = hasSlug ? Math.max(1, firstSlugIdx) : page.lines.length;
    const cueNames = new Set();
    for (let i = startScan; i < page.lines.length - 1; i++) {
      if (looksLikeCharacterCue(page.lines[i], page.lines[i + 1], page.width || 612)) {
        const n = cueName(page.lines[i].text);
        if (n) cueNames.add(n);
      }
    }
    cueCount += cueNames.size;

    // Front matter: a page before any heading with no heading at all.
    if (!hasSlug && opts.skipFrontMatter && pageIndex === 0) {
      pagesInfo.push({ page: pageNumber, role: 'skipped', lineCount: page.lines.length });
      emit({ step: 'skip', page: pageNumber, status: 'info', detail: 'No scene heading before the first scene — treated as title/front matter.' });
      continue;
    }

    const previousHeading = lastHeadingBefore(layout, pageIndex);

    if (!hasSlug) {
      // Continuation page: ask what the open scene adds on this page.
      let cont = null;
      let lastErr = null;
      let previousJson = null;
      for (let attempt = 0; attempt <= 1; attempt++) {
        const messages = attempt === 0
          ? buildContinuationMessages({ pageNumber, totalPages: pages.length, linesText, image, previousHeading })
          : buildRepairMessages({ pageNumber, linesText, image, previousJson, issues: [{ code: 'invalid_json', message: lastErr?.message ?? 'Reply was not valid JSON. Return JSON only.' }], kind: 'continuation' });
        try {
          const res = await provider.completeJSON(messages, { maxTokens: opts.maxTokens, temperature: opts.temperature });
          addUsage(res);
          cont = normalizeContinuation(res.json);
          previousJson = res.json;
          lastErr = null;
          break;
        } catch (err) {
          if (!(err instanceof ParseError)) throw err;
          lastErr = err;
          emit({ step: 'parse_error', page: pageNumber, attempt: attempt + 1, status: 'error', detail: err.message });
        }
      }
      if (!cont) throw lastErr ?? new Error(`continuation page ${pageNumber} failed`);
      continuations.push({ pageIndex, cont });
      pagesInfo.push({ page: pageNumber, role: 'continuation', lineCount: page.lines.length, continuing: cont.continuing });
      emit({
        step: 'continuation',
        page: pageNumber,
        status: cont.continuing ? 'ok' : 'info',
        detail: cont.continuing
          ? `Continues the open scene — adds ${ELEMENT_FIELDS.reduce((n, f) => n + (cont.add?.[f]?.length ?? 0), 0)} element(s).`
          : 'Not a continuation of an open scene.',
      });
      continue;
    }

    // Page with one or more scene headings.
    let attempt = 0;
    let best = null; // { scenes, issues }
    let lastJson = null;
    let repairIssues = null;
    let pagePassedFirstTry = false;

    while (attempt <= opts.maxRepairAttempts) {
      emit({ step: 'read', page: pageNumber, attempt: attempt + 1, status: 'working', detail: attempt === 0 ? `Reading page ${pageNumber}/${pages.length}` : `Repair turn ${attempt} for page ${pageNumber}` });
      let res;
      try {
        const messages = attempt === 0
          ? buildPageMessages({ pageNumber, totalPages: pages.length, linesText, image, previousHeading })
          : buildRepairMessages({ pageNumber, linesText, image, previousJson: lastJson, issues: repairIssues });
        res = await provider.completeJSON(messages, { maxTokens: opts.maxTokens, temperature: opts.temperature });
      } catch (err) {
        if (err instanceof ParseError) {
          repairIssues = [{ level: 'error', code: 'invalid_json', message: `Your reply was not valid JSON (${err.message}). Return one JSON object with a "scenes" array and nothing else.` }];
          lastJson = lastJson ?? {};
          emit({ step: 'parse_error', page: pageNumber, attempt: attempt + 1, status: 'error', detail: err.message });
          if (attempt === opts.maxRepairAttempts) {
            if (!best) best = { scenes: [], issues: repairIssues };
            break;
          }
          attempt++;
          continue;
        }
        throw err;
      }
      addUsage(res);
      lastJson = res.json;
      const normalized = normalizeExtraction(res.json);
      const anchored = reconcileSlugLines(page, normalized.scenes);
      const issues = verifyPageExtraction(page, anchored, pageIndex);
      const errors = issues.filter((i) => i.level === 'error');
      const warnings = issues.filter((i) => i.level === 'warn');
      const score = errors.length * 100 + warnings.length;
      if (!best || score < best.score) best = { scenes: anchored, issues, errors, warnings, score, attempts: attempt + 1 };

      emit({
        step: 'check',
        page: pageNumber,
        attempt: attempt + 1,
        status: errors.length ? 'error' : 'ok',
        detail: errors.length
          ? `${anchored.length} scene(s) found; ${errors.length} check(s) failed: ${errors.map((e) => e.code).join(', ')}`
          : `${anchored.length} scene(s) found; all deterministic checks passed${anchored.filter((s) => s.recoveredLine).length ? ` (${anchored.filter((s) => s.recoveredLine).length} heading line(s) anchored from layout text)` : ''}.`,
        issues: errors.map((e) => ({ code: e.code, message: e.message })),
      });

      if (!errors.length) {
        if (attempt === 0) pagePassedFirstTry = true;
        break;
      }
      repairIssues = errors;
      if (attempt === opts.maxRepairAttempts) {
        unresolvedIssues.push(...errors.map((e) => ({ page: pageNumber, ...e })));
        break;
      }
      repairStats.repairs += 1;
      emit({ step: 'repair', page: pageNumber, attempt: attempt + 1, status: 'repair', detail: `Sending ${errors.length} complaint(s) back to the model: ${errors.map((e) => e.code).join(', ')}` });
      attempt++;
    }

    if (pagePassedFirstTry) repairStats.pagesFirstTry += 1;
    else if (best && best.attempts > 1) repairStats.pagesRepaired += 1;

    for (const w of best.warnings ?? []) {
      if (w.code !== 'time_unknown' && w.code !== 'no_synopsis') unresolvedIssues.push({ page: pageNumber, ...w });
    }

    pagesInfo.push({ page: pageNumber, role: 'scenes', lineCount: page.lines.length, scenes: best.scenes.length, attempts: best.attempts ?? attempt + 1 });
    for (const s of best.scenes) sceneEntries.push({ pageIndex, lineIndex: s.lineIndex, scene: s });
  }

  // ---- Order scenes, attach continuation adds, measure eighths -------------
  sceneEntries.sort((a, b) => a.pageIndex - b.pageIndex || a.lineIndex - b.lineIndex);

  const scenes = sceneEntries.map((entry, i) => {
    const page = pages[entry.pageIndex];
    const lineText = cleanText(page.lines[entry.lineIndex].text);
    const printed = lineText.match(/^(\d+[A-Z]?)\.?\s+/);
    const sceneNumber = entry.scene.sceneNumber ?? (printed ? printed[1] : null);
    const heading = lineText.replace(/^(?:\d+[A-Z]?\.?\s+)/, '').trim();
    const parsed = parseHeading(heading);
    return {
      id: i + 1,
      sceneNumber,
      heading,
      intExt: parsed.intExt,
      location: parsed.location,
      timeOfDay: parsed.timeOfDay,
      timeBucket: parsed.timeBucket,
      pageIndex: entry.pageIndex,
      page: entry.pageIndex + 1,
      lineIndex: entry.lineIndex,
      lineNumber: entry.lineIndex + 1,
      recoveredLine: !!entry.scene.recoveredLine,
      synopsis: entry.scene.synopsis,
      cast: entry.scene.cast,
      extras: entry.scene.extras,
      props: entry.scene.props,
      wardrobe: entry.scene.wardrobe,
      makeup: entry.scene.makeup,
      vehicles: entry.scene.vehicles,
      animals: entry.scene.animals,
      stunts: entry.scene.stunts,
      sfx: entry.scene.sfx,
      vfx: entry.scene.vfx,
      sound: entry.scene.sound,
      equipment: entry.scene.equipment,
      notes: entry.scene.notes,
      evidence: entry.scene.evidence,
      continuedPages: [],
    };
  });

  // Fold continuation pages into the scene that is open when they are read.
  for (const { pageIndex, cont } of continuations) {
    if (!cont.continuing) continue;
    let target = null;
    for (const s of scenes) if (s.pageIndex < pageIndex) target = s;
    if (!target) continue;
    mergeContinuation(target, cont);
    target.continuedPages.push(pageIndex + 1);
  }

  const measured = measureScenes(layout, scenes.map((s) => ({ pageIndex: s.pageIndex, lineIndex: s.lineIndex })));
  scenes.forEach((s, i) => {
    s.eighths = measured[i].eighths;
    s.startEighth = measured[i].startEighth;
  });

  // ---- Summary aggregates ---------------------------------------------------
  const castMap = new Map();
  for (const s of scenes) {
    for (const m of s.cast) {
      if (!castMap.has(m.name)) castMap.set(m.name, { name: m.name, scenes: [], eighths: 0, speakingScenes: 0, tags: [] });
      const c = castMap.get(m.name);
      c.scenes.push(s.id);
      c.eighths += s.eighths;
      if (m.speaking) c.speakingScenes += 1;
      c.tags = [...new Set([...c.tags, ...m.tags])];
    }
  }
  const castSummary = [...castMap.values()].sort((a, b) => b.eighths - a.eighths || b.scenes.length - a.scenes.length || a.name.localeCompare(b.name));

  const locationMap = new Map();
  for (const s of scenes) {
    const key = s.location;
    if (!locationMap.has(key)) locationMap.set(key, { location: key, scenes: [], eighths: 0, intExt: new Set(), buckets: new Set() });
    const l = locationMap.get(key);
    l.scenes.push(s.id);
    l.eighths += s.eighths;
    l.intExt.add(s.intExt);
    l.buckets.add(s.timeBucket);
  }
  const locations = [...locationMap.values()].map((l) => ({ ...l, intExt: [...l.intExt], buckets: [...l.buckets] }));

  const slugCands = slugCandidates(layout);
  const anchoredKeys = new Set(scenes.map((s) => `${s.pageIndex}:${s.lineIndex}`));
  const matchedSlugCount = slugCands.filter((c) => anchoredKeys.has(`${c.pageIndex}:${c.lineIndex}`)).length;
  const unresolvedCodes = unresolvedIssues.reduce((acc, i) => {
    acc[i.code] = (acc[i.code] ?? 0) + 1;
    return acc;
  }, {});
  repairStats.unresolved = unresolvedIssues.length;

  const checks = buildChecks({
    layout,
    scenes,
    pagesInfo,
    repairStats,
    slugCoverage: {
      total: slugCands.length,
      matched: matchedSlugCount,
      missed: Math.max(0, slugCands.length - matchedSlugCount),
      ungroundedCast: unresolvedCodes.cast_not_in_page ?? 0,
      cueCount,
      cueMissed: unresolvedCodes.cue_missed ?? 0,
    },
  });

  const costUSD = estimateCostUSD(usage, model);

  emit({
    step: 'done',
    status: 'ok',
    detail: `${scenes.length} scenes · ${scenes.reduce((a, s) => a + s.eighths, 0)}/8 pages · ${locations.length} location(s) · ${castSummary.length} cast · ${usage.requests} model request(s)`,
  });

  return {
    version: 1,
    meta: {
      tool: 'Eighths',
      source: sourceName,
      model,
      provider: 'Nebius Token Factory',
      createdAt: nowISO(),
      pageCount: pages.length,
      sceneCount: scenes.length,
      totalEighths: scenes.reduce((a, s) => a + s.eighths, 0),
      options: { maxRepairAttempts: opts.maxRepairAttempts, temperature: opts.temperature },
    },
    pages: pagesInfo,
    scenes,
    castSummary,
    locations,
    checks,
    trace,
    usage: { ...usage, costUSD },
    unresolvedIssues,
  };
}

/** Recompute eighths for a stored result against a layout (used by tests). */
export function remeasure(result, layout) {
  const measured = measureScenes(layout, result.scenes.map((s) => ({ pageIndex: s.pageIndex, lineIndex: s.lineIndex })));
  result.scenes.forEach((s, i) => {
    s.eighths = measured[i].eighths;
    s.startEighth = measured[i].startEighth;
  });
  return result;
}
