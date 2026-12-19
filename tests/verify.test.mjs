import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeExtraction, reconcileSlugLines, verifyPageExtraction } from '../src/verify.js';

function page() {
  return {
    page: 1,
    width: 612,
    height: 792,
    lines: [
      { y: 72, x: 108, text: '1. EXT. BUS DEPOT - NIGHT' },
      { y: 96, x: 108, text: 'Rain falls on the waiting bus.' },
      { y: 120, x: 266, text: 'MIRA' },
      { y: 132, x: 187, text: "You're late." },
      { y: 156, x: 108, text: '2. INT. BUS 47 - NIGHT' },
      { y: 180, x: 108, text: 'Mira sits down in the driver seat.' },
    ],
  };
}

function extraction(scenes) {
  return normalizeExtraction({ scenes });
}

test('a clean extraction passes every check', () => {
  const p = page();
  const norm = extraction([
    { slug_line: 1, scene_number: '1', heading: 'EXT. BUS DEPOT - NIGHT', synopsis: 'Mira waits in the rain.', cast: [{ name: 'MIRA', speaking: true }], props: ['thermos'] },
    { slug_line: 5, scene_number: '2', heading: 'INT. BUS 47 - NIGHT', synopsis: 'Mira boards.', cast: [{ name: 'MIRA', speaking: false }] },
  ]);
  const scenes = reconcileSlugLines(p, norm.scenes);
  const issues = verifyPageExtraction(p, scenes, 0);
  assert.deepEqual(issues.filter((i) => i.level === 'error'), []);
  assert.deepEqual(scenes.map((s) => [s.lineIndex, s.props]), [[0, ['THERMOS']], [4, []]]);
});

test('a heading line with no extracted scene is reported', () => {
  const p = page();
  const scenes = reconcileSlugLines(p, extraction([
    { slug_line: 5, heading: 'INT. BUS 47 - NIGHT', synopsis: 'x', cast: [{ name: 'MIRA', speaking: false }] },
  ]).scenes);
  const errors = verifyPageExtraction(p, scenes, 0).filter((i) => i.level === 'error');
  assert.ok(errors.some((e) => e.code === 'slug_missed' && /L1\b/.test(e.message)));
});

test('a character cue missing from the cast list is reported', () => {
  const p = page();
  const scenes = reconcileSlugLines(p, extraction([
    { slug_line: 1, heading: 'EXT. BUS DEPOT - NIGHT', synopsis: 'x', cast: [] },
    { slug_line: 5, heading: 'INT. BUS 47 - NIGHT', synopsis: 'x', cast: [] },
  ]).scenes);
  const errors = verifyPageExtraction(p, scenes, 0).filter((i) => i.level === 'error');
  assert.ok(errors.some((e) => e.code === 'cue_missed' && /MIRA/.test(e.message)));
});

test('a cast name that never appears on the page is reported', () => {
  const p = page();
  const scenes = reconcileSlugLines(p, extraction([
    { slug_line: 1, heading: 'EXT. BUS DEPOT - NIGHT', synopsis: 'x', cast: [{ name: 'GHOST', speaking: true }, { name: 'MIRA', speaking: true }] },
    { slug_line: 5, heading: 'INT. BUS 47 - NIGHT', synopsis: 'x', cast: [] },
  ]).scenes);
  const errors = verifyPageExtraction(p, scenes, 0).filter((i) => i.level === 'error');
  assert.ok(errors.some((e) => e.code === 'cast_not_in_page' && /GHOST/.test(e.message)));
});

test('reconcileSlugLines recovers a wrong line number from the heading text', () => {
  const p = page();
  const scenes = reconcileSlugLines(p, extraction([
    { slug_line: 4, heading: 'EXT. BUS DEPOT - NIGHT', synopsis: 'x', cast: [{ name: 'MIRA', speaking: true }] },
  ]).scenes);
  assert.equal(scenes[0].lineIndex, 0);
  assert.equal(scenes[0].recoveredLine, true);
  assert.equal(scenes[0].heading, 'EXT. BUS DEPOT - NIGHT');
});

test('scenes that cannot be anchored to any line are dropped', () => {
  const p = page();
  const scenes = reconcileSlugLines(p, extraction([
    { slug_line: 99, heading: 'EXT. NOWHERE - DAY', synopsis: 'x', cast: [] },
  ]).scenes);
  assert.equal(scenes.length, 0);
});
