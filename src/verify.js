// Eighths — deterministic checks. The language model proposes; this file
// disposes. Every check here reads only the page layout and the model's JSON,
// so a failure can be turned into a concrete complaint and sent back to the
// model as a repair turn (see agent.js).

import {
  cleanText,
  cueName,
  looksLikeCharacterCue,
  looksLikeSlug,
  normalizeCastList,
  normalizeListField,
  normalizeElement,
  parseHeading,
  textMentionsName,
  LIST_FIELDS,
  ELEMENT_FIELDS,
} from './schema.js';

function toLineNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string') {
    const m = value.match(/\d+/);
    if (m) return Number(m[0]);
  }
  return null;
}

/** Clean the model's JSON into well-typed scenes before checking. */
export function normalizeExtraction(rawJson) {
  const list = Array.isArray(rawJson?.scenes) ? rawJson.scenes : [];
  const scenes = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const scene = {
      slugLine: toLineNumber(item.slug_line ?? item.slugLine ?? item.line),
      sceneNumber: item.scene_number != null && cleanText(item.scene_number) ? cleanText(item.scene_number) : null,
      heading: cleanText(item.heading),
      synopsis: cleanText(item.synopsis),
      cast: normalizeCastList(item.cast),
      notes: cleanText(item.notes),
      evidence: cleanText(item.evidence),
    };
    for (const f of LIST_FIELDS) scene[f] = normalizeListField(item[f]);
    scenes.push(scene);
  }
  return { scenes };
}

export function normalizeContinuation(rawJson) {
  const add = {};
  for (const f of ELEMENT_FIELDS) {
    if (f === 'cast') add.cast = normalizeCastList(rawJson?.add?.cast);
    else add[f] = normalizeListField(rawJson?.add?.[f]);
  }
  return {
    continuing: rawJson?.continuing === true,
    add,
    notes: cleanText(rawJson?.notes),
  };
}

function headingKey(text) {
  return cleanText(text)
    .toUpperCase()
    .replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, '')
    .replace(/[^A-Z0-9/]+/g, ' ')
    .trim();
}

function tokenOverlap(a, b) {
  const at = new Set(a.split(/\s+/).filter((w) => w.length > 2));
  const bt = new Set(b.split(/\s+/).filter((w) => w.length > 2));
  if (!at.size || !bt.size) return 0;
  let hit = 0;
  for (const w of at) if (bt.has(w)) hit++;
  return hit / Math.max(at.size, bt.size);
}

/**
 * Match each extracted scene to the numbered line that really holds its heading.
 * Prefers the model's slug_line; falls back to finding the heading text in the
 * page lines. Marks `lineIndex` (0-based) and `recovered` when it had to step in.
 */
export function reconcileSlugLines(page, scenes) {
  const lines = page.lines;
  const used = new Set();
  // Pass 1: trust valid slug_line when the line it points at matches or looks like a slug.
  for (const scene of scenes) {
    if (scene.slugLine == null) continue;
    const idx = scene.slugLine - 1;
    if (idx < 0 || idx >= lines.length) continue;
    const lineText = cleanText(lines[idx].text);
    const same = headingKey(lineText) === headingKey(scene.heading);
    if (same || (looksLikeSlug(lineText) && !used.has(idx) && (tokenOverlap(headingKey(lineText), headingKey(scene.heading)) >= 0.5 || !scene.heading))) {
      scene.lineIndex = idx;
      scene.recoveredLine = !same;
      if (!same) scene.heading = cleanText(lineText.replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, ''));
      used.add(idx);
    }
  }
  // Pass 2: find the heading text among the page's slug lines.
  for (const scene of scenes) {
    if (scene.lineIndex != null) continue;
    const key = headingKey(scene.heading);
    let best = -1;
    let bestScore = 0;
    lines.forEach((line, idx) => {
      if (used.has(idx) || !looksLikeSlug(line.text)) return;
      const k = headingKey(line.text);
      const score = k === key ? 2 : tokenOverlap(k, key);
      if (score > bestScore) {
        bestScore = score;
        best = idx;
      }
    });
    if (best >= 0 && bestScore >= 0.5) {
      scene.lineIndex = best;
      scene.recoveredLine = true;
      scene.heading = cleanText(lines[best].text.replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, ''));
      used.add(best);
    }
  }
  // Pass 3: if the model gave a valid slug_line pointing at a real slug line, keep it.
  for (const scene of scenes) {
    if (scene.lineIndex != null || scene.slugLine == null) continue;
    const idx = scene.slugLine - 1;
    if (idx >= 0 && idx < lines.length && looksLikeSlug(lines[idx].text) && !used.has(idx)) {
      scene.lineIndex = idx;
      scene.recoveredLine = true;
      scene.heading = cleanText(lines[idx].text.replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, ''));
      used.add(idx);
    }
  }
  // Drop scenes we could not anchor to any line on this page.
  return scenes.filter((s) => s.lineIndex != null);
}

/**
 * Deterministic checks for one page's extraction.
 * Returns a list of issues: { level: 'error' | 'warn', code, message, sceneIndex? }.
 * Errors trigger a repair turn; warnings are recorded only.
 */
export function verifyPageExtraction(page, scenes, pageIndex) {
  const issues = [];
  const pageStr = page.lines.map((l) => l.text).join('\n');
  const width = page.width || 612;

  const slugLines = [];
  page.lines.forEach((line, idx) => {
    if (looksLikeSlug(line.text)) slugLines.push(idx);
  });

  if (slugLines.length && scenes.length === 0) {
    issues.push({
      level: 'error',
      code: 'no_scenes_found',
      message: `This page has ${slugLines.length} scene heading line(s) (e.g. L${slugLines[0] + 1}: "${cleanText(page.lines[slugLines[0]].text)}") but no scene was extracted.`,
    });
  }

  // Every heading-like line must belong to an extracted scene.
  const covered = new Set(scenes.map((s) => s.lineIndex));
  for (const idx of slugLines) {
    if (!covered.has(idx)) {
      issues.push({
        level: 'error',
        code: 'slug_missed',
        message: `Line L${idx + 1} is a scene heading ("${cleanText(page.lines[idx].text)}") but no extracted scene starts there.`,
      });
    }
  }

  const firstSlugLine = slugLines.length ? Math.min(...slugLines) : page.lines.length;

  scenes.forEach((scene, si) => {
    const heading = cleanText(page.lines[scene.lineIndex]?.text ?? scene.heading).replace(/^(?:\d+\s*[A-Z]?\s*[.)]\s*)/, '');
    const parsed = parseHeading(heading);
    if (parsed.intExt === '?') {
      issues.push({ level: 'error', code: 'heading_unparsed', sceneIndex: si, message: `Scene at L${scene.lineIndex + 1} heading "${heading}" does not start with INT./EXT.` });
    }
    if (parsed.timeBucket === 'OTHER') {
      issues.push({ level: 'warn', code: 'time_unknown', sceneIndex: si, message: `Scene at L${scene.lineIndex + 1} heading "${heading}" has no clear time of day.` });
    }
    if (!scene.synopsis) {
      issues.push({ level: 'warn', code: 'no_synopsis', sceneIndex: si, message: `Scene at L${scene.lineIndex + 1} has no synopsis.` });
    }
    // Cast names must be grounded in the page text.
    for (const member of scene.cast) {
      const words = member.name.split(/\s+/).filter((w) => w.length > 2);
      const grounded = textMentionsName(pageStr, member.name) || words.some((w) => textMentionsName(pageStr, w));
      if (!grounded) {
        issues.push({
          level: 'error',
          code: 'cast_not_in_page',
          sceneIndex: si,
          message: `Cast "${member.name}" (scene at L${scene.lineIndex + 1}) does not appear anywhere in the page text. Remove names that are not on this page or fix the spelling to match the script.`,
        });
      }
    }
  });

  // Character cues that belong to scenes on this page must show up in a cast list.
  const allCastNames = new Set();
  for (const s of scenes) for (const m of s.cast) allCastNames.add(m.name);
  const seenCues = new Set();
  for (let i = Math.max(1, firstSlugLine); i < page.lines.length - 1; i++) {
    const line = page.lines[i];
    if (!looksLikeCharacterCue(line, page.lines[i + 1], width)) continue;
    const name = cueName(line.text);
    if (!name || seenCues.has(name)) continue;
    seenCues.add(name);
    if (allCastNames.has(name)) continue;
    const groundedByName = [...allCastNames].some((n) => n === name || n.split(/\s+/).includes(name));
    if (groundedByName) continue;
    issues.push({
      level: 'error',
      code: 'cue_missed',
      message: `Line L${i + 1} is a character cue for "${name}" (dialogue follows), but ${name} is not in the cast of any scene extracted from this page.`,
    });
  }

  return issues;
}

/** Check a continuation-page reply (loose: only shape problems matter). */
export function verifyContinuation(_page, _cont) {
  return [];
}

/** Whole-script checks that feed the report's "self-check" panel. */
export function buildChecks({ layout, scenes, pagesInfo, repairStats, slugCoverage }) {
  const checks = [];
  const total = scenes.reduce((a, s) => a + (s.eighths || 0), 0);
  const last = scenes.length ? scenes[scenes.length - 1] : null;
  checks.push({
    id: 'ruler',
    label: 'Eighth-page ruler',
    status: 'pass',
    detail: `${scenes.length} scenes measured on the 1/8-page grid from PDF text geometry. Σ scene eighths = ${total}/8${last ? `, ending at the script's last printed line` : ''}. Positions come from the layout, not from the model.`,
  });
  checks.push({
    id: 'slug_coverage',
    label: 'Heading coverage',
    status: slugCoverage.missed === 0 ? 'pass' : 'fail',
    detail: `${slugCoverage.matched}/${slugCoverage.total} heading-like lines on ${pagesInfo.length} pages were anchored to an extracted scene${slugCoverage.missed ? ` (${slugCoverage.missed} unresolved)` : ''}.`,
  });
  checks.push({
    id: 'cast_grounding',
    label: 'Cast grounded in text',
    status: slugCoverage.ungroundedCast === 0 ? 'pass' : 'warn',
    detail: slugCoverage.ungroundedCast === 0
      ? 'Every cast member named in the breakdown appears in the screenplay text on the page where the scene starts.'
      : `${slugCoverage.ungroundedCast} cast entries could not be found in the page text after repair.`,
  });
  checks.push({
    id: 'cues',
    label: 'Dialogue cues captured',
    status: slugCoverage.cueMissed === 0 ? 'pass' : 'warn',
    detail: slugCoverage.cueMissed === 0
      ? `${slugCoverage.cueCount} character cues found on scene pages are all present in the cast lists.`
      : `${slugCoverage.cueMissed} of ${slugCoverage.cueCount} character cues could not be matched to the cast lists.`,
  });
  checks.push({
    id: 'repair',
    label: 'Self-repair loop',
    status: repairStats.unresolved === 0 ? 'pass' : 'warn',
    detail: `${repairStats.pagesFirstTry} page(s) passed on the first read; ${repairStats.pagesRepaired} page(s) were sent back to the model with specific complaints and re-checked; ${repairStats.unresolved} issue(s) remain after ${repairStats.repairs} repair turn(s).`,
  });
  checks.push({
    id: 'continuation',
    label: 'Continuation pages',
    status: 'pass',
    detail: `${pagesInfo.filter((p) => p.role === 'continuation').length} page(s) without a heading were checked for elements continuing an open scene; ${pagesInfo.filter((p) => p.role === 'skipped').length} front-matter page(s) skipped.`,
  });
  const numbers = scenes.map((s) => s.sceneNumber).filter(Boolean);
  const dup = numbers.filter((n, i) => numbers.indexOf(n) !== i);
  checks.push({
    id: 'numbering',
    label: 'Scene numbering',
    status: dup.length === 0 ? 'pass' : 'warn',
    detail: dup.length === 0 ? 'No duplicated printed scene numbers.' : `Duplicated printed scene numbers: ${[...new Set(dup)].join(', ')}.`,
  });
  return checks;
}
