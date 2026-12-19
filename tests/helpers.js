// Shared test fixtures and a scripted "model" built from the authored golden
// breakdown. The mock stands in for the vision model only in offline tests:
// it returns exactly what the model is asked to return (page JSON), so the
// agent, verifier, ruler, scheduler and reports are exercised end to end.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.dirname(here);

export function loadLayout() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/demo/layout.json'), 'utf8'));
}

export function loadGolden() {
  return JSON.parse(fs.readFileSync(path.join(here, 'fixtures/sample-golden.json'), 'utf8'));
}

export function sceneToPageJson(s) {
  return {
    slug_line: s.lineIndex + 1,
    scene_number: String(s.number),
    heading: s.heading,
    synopsis: s.synopsis,
    cast: s.cast.map((c) => ({ name: c.name, speaking: !!c.speaking })),
    extras: s.extras,
    props: s.props,
    wardrobe: s.wardrobe,
    makeup: s.makeup,
    vehicles: s.vehicles,
    animals: s.animals,
    stunts: s.stunts,
    sfx: s.sfx,
    vfx: s.vfx,
    sound: s.sound,
    equipment: s.equipment,
    notes: '',
    evidence: s.synopsis,
  };
}

export function goldenPageJson(golden, pageIndex) {
  return { scenes: golden.scenes.filter((s) => s.pageIndex === pageIndex).map(sceneToPageJson) };
}

/** Find which page the prompt is about (1-based) and whether it is a repair turn. */
export function parsePrompt(messages) {
  const user = messages[messages.length - 1];
  const text = Array.isArray(user.content) ? user.content.map((p) => p.text ?? '').join('\n') : String(user.content);
  const isContinuation = /has no scene heading/i.test(text) && !/failed the automatic checks/i.test(text);
  const isRepair = /failed the automatic checks/i.test(text);
  const m = text.match(/page (\d+)/i);
  return { page: m ? Number(m[1]) : null, isRepair, isContinuation, text };
}

/**
 * A responder for MockProvider that answers from the golden breakdown.
 * `mutate(pageIndex, pageJson, ctx)` may edit the reply (used to simulate a
 * model that misses something on the first read and fixes it on repair).
 */
export function goldenResponder(golden, mutate) {
  const callsByPage = new Map();
  return (messages) => {
    const { page, isRepair, isContinuation } = parsePrompt(messages);
    const pageIndex = page - 1;
    const count = (callsByPage.get(pageIndex) ?? 0) + 1;
    callsByPage.set(pageIndex, count);
    if (isContinuation) {
      return { continuing: false, add: {}, notes: '' };
    }
    const json = goldenPageJson(golden, pageIndex);
    const ctx = { pageIndex, isRepair, call: count };
    if (mutate) return mutate(pageIndex, json, ctx) ?? json;
    return json;
  };
}
