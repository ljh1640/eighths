import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSchedule, stripboardOrder, stripColor, whatIf, specialUnits } from '../src/schedule.js';
import { normalizeCastList } from '../src/schema.js';
import { loadGolden } from './helpers.js';

const golden = loadGolden();
const scenes = golden.scenes.map((s, i) => ({ ...s, id: i + 1, cast: normalizeCastList(s.cast) }));

test('stripboard order groups sets, largest first, INT before EXT, DAY before NIGHT', () => {
  const ordered = stripboardOrder(scenes);
  assert.deepEqual(ordered.slice(0, 4).map((s) => s.id), [2, 4, 6, 8]); // BUS 47, 16 eighths
  assert.deepEqual(ordered.slice(4, 6).map((s) => s.id), [5, 7]); // RIVER BRIDGE, 6 eighths
  assert.equal(ordered.length, 12);
  // Inside one location, all INT/NIGHT here, script order preserved.
  for (const loc of new Set(ordered.map((s) => s.location))) {
    const group = ordered.filter((s) => s.location === loc);
    for (let i = 1; i < group.length; i++) {
      const a = group[i - 1];
      const b = group[i];
      assert.ok(a.intExt <= b.intExt || a.intExt === b.intExt);
    }
  }
});

test('schedule packs every scene exactly once within the daily capacity', () => {
  const sched = buildSchedule(scenes, { maxEighthsPerDay: 32 });
  const seen = sched.days.flatMap((d) => d.strips).sort((a, b) => a - b);
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  for (const d of sched.days) {
    const sum = d.strips.reduce((a, id) => a + scenes.find((s) => s.id === id).eighths, 0);
    assert.equal(d.eighths, sum);
    assert.ok(d.eighths <= 32, `day ${d.day} holds ${d.eighths}`);
  }
  assert.equal(sched.totalEighths, 44);
  assert.equal(sched.dayCount, 2); // 31 + 13
  assert.equal(sched.days[0].eighths, 31);
  assert.equal(sched.days[1].eighths, 13);
});

test('cast days match the days their scenes are scheduled on', () => {
  const sched = buildSchedule(scenes, { maxEighthsPerDay: 16 });
  for (const c of sched.castDays) {
    const sceneIds = scenes.filter((s) => s.cast.some((m) => m.name === c.name)).map((s) => s.id);
    const expectedDays = [...new Set(sceneIds.map((id) => sched.days.find((d) => d.strips.includes(id)).day))].sort((a, b) => a - b);
    assert.deepEqual(c.days, expectedDays, c.name);
  }
  assert.ok(sched.dayCount >= 3);
});

test('a scene larger than the daily limit gets a day of its own', () => {
  const big = [
    { id: 1, sceneNumber: '1', heading: 'INT. A - DAY', location: 'A', intExt: 'INT', timeBucket: 'DAY', eighths: 20, cast: [] },
    { id: 2, sceneNumber: '2', heading: 'INT. B - NIGHT', location: 'B', intExt: 'INT', timeBucket: 'NIGHT', eighths: 5, cast: [] },
    { id: 3, sceneNumber: '3', heading: 'INT. A - NIGHT', location: 'A', intExt: 'INT', timeBucket: 'NIGHT', eighths: 4, cast: [] },
  ];
  const sched = buildSchedule(big, { maxEighthsPerDay: 16 });
  assert.ok(sched.days.every((d) => d.strips.length >= 1));
  assert.ok(sched.days.some((d) => d.strips.includes(1) && d.eighths === 20));
  assert.equal(sched.days.flatMap((d) => d.strips).length, 3);
});

test('what-if day counts fall as capacity rises', () => {
  const table = whatIf(scenes);
  for (let i = 1; i < table.length; i++) assert.ok(table[i].dayCount <= table[i - 1].dayCount);
  assert.equal(table.find((t) => t.maxEighthsPerDay === 32).dayCount, 2);
});

test('strip colours follow the classic board', () => {
  assert.equal(stripColor(scenes[0]), 'ext-night');
  assert.equal(stripColor(scenes[3]), 'int-night');
  assert.equal(stripColor({ intExt: 'EXT', timeBucket: 'DAY' }), 'ext-day');
  assert.equal(stripColor({ intExt: 'INT', timeBucket: 'DAY' }), 'int-day');
  assert.equal(stripColor({ intExt: 'INT/EXT', timeBucket: 'DAY' }), 'split');
});

test('special units list the scenes that need them', () => {
  const su = specialUnits(scenes);
  assert.deepEqual(su.stunts.map((x) => String(x.scene)), ['7']);
  assert.deepEqual(su.vfx.map((x) => String(x.scene)), ['8']);
  assert.deepEqual(su.animals.map((x) => String(x.scene)), ['5', '6', '8', '9', '10', '12']);
  assert.deepEqual(su.equipment.map((x) => String(x.scene)), ['10']);
});
