import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHeading,
  looksLikeSlug,
  normalizeCastMember,
  normalizeCastList,
  normalizeListField,
  looksLikeCharacterCue,
  cueName,
  textMentionsName,
  timeBucket,
} from '../src/schema.js';

test('parseHeading splits INT/EXT, location and time', () => {
  assert.deepEqual(parseHeading('12. INT. HOSPITAL ROOM - NIGHT'), {
    intExt: 'INT', location: 'HOSPITAL ROOM', timeOfDay: 'NIGHT', timeBucket: 'NIGHT',
  });
  const car = parseHeading('INT./EXT. CAR (MOVING) - DAY');
  assert.equal(car.intExt, 'INT/EXT');
  assert.equal(car.location, 'CAR (MOVING)');
  assert.equal(car.timeBucket, 'DAY');
  const ext = parseHeading('EXT. RIVER BRIDGE - DAWN');
  assert.equal(ext.intExt, 'EXT');
  assert.equal(ext.location, 'RIVER BRIDGE');
  assert.equal(ext.timeBucket, 'DAWN');
});

test('parseHeading handles multi-dash headings and missing dashes', () => {
  const multi = parseHeading('EXT. HOSPICE STEPS - SIDE ENTRANCE - DUSK');
  assert.equal(multi.intExt, 'EXT');
  assert.equal(multi.timeBucket, 'DUSK');
  assert.match(multi.location, /HOSPICE STEPS/);
  const noDash = parseHeading('INT. KITCHEN NIGHT');
  assert.equal(noDash.intExt, 'INT');
  assert.equal(noDash.timeBucket, 'NIGHT');
  assert.equal(noDash.location, 'KITCHEN');
});

test('looksLikeSlug accepts printed scene numbers but rejects prose', () => {
  assert.equal(looksLikeSlug('1. EXT. BUS DEPOT - NIGHT'), true);
  assert.equal(looksLikeSlug('22A. INT. BUS 47 - NIGHT'), true);
  assert.equal(looksLikeSlug('INT. KITCHEN - DAY'), true);
  assert.equal(looksLikeSlug('Mira pulls the door open.'), false);
  assert.equal(looksLikeSlug('INTERIOR design books line the wall.'), false);
  assert.equal(looksLikeSlug('EXT. RIVER'), false); // no dash, no time word
});

test('timeBucket groups similar times of day', () => {
  assert.equal(timeBucket('NIGHT'), 'NIGHT');
  assert.equal(timeBucket('SUNSET'), 'DUSK');
  assert.equal(timeBucket('MORNING'), 'DAWN');
  assert.equal(timeBucket('DAY'), 'DAY');
  assert.equal(timeBucket('LATER'), 'OTHER');
});

test('normalizeCastMember pulls tags out of names', () => {
  assert.deepEqual(normalizeCastMember('DISPATCHER (V.O.)'), [{ name: 'DISPATCHER', tags: ['V.O.'], speaking: true }]);
  const cont = normalizeCastMember('MIRA (CONT\'D)');
  assert.equal(cont[0].name, 'MIRA');
  assert.deepEqual(cont[0].tags, ["CONT'D"]);
  const split = normalizeCastMember('MIRA AND JUN');
  assert.deepEqual(split.map((m) => m.name), ['MIRA', 'JUN']);
});

test('normalizeCastList merges duplicates and keeps speaking if any entry speaks', () => {
  const out = normalizeCastList([
    { name: 'MIRA', speaking: false },
    { name: 'mira (V.O.)', speaking: true },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'MIRA');
  assert.equal(out[0].speaking, true);
  assert.deepEqual(out[0].tags, ['V.O.']);
});

test('normalizeListField upper-cases, trims and de-duplicates', () => {
  assert.deepEqual(normalizeListField([' clay pot ', 'CLAY POT.', 'Seedling']), ['CLAY POT', 'SEEDLING']);
  assert.deepEqual(normalizeListField(null), []);
});

test('looksLikeCharacterCue reads indentation from layout', () => {
  const cue = { text: 'MIRA', x: 266 };
  const dialogue = { text: "You're lucky.", x: 187 };
  assert.equal(looksLikeCharacterCue(cue, dialogue, 612), true);
  assert.equal(looksLikeCharacterCue({ text: 'RAIN HAMMERS THE BRIDGE.', x: 108 }, dialogue, 612), false);
  assert.equal(looksLikeCharacterCue(cue, { text: 'INT. BUS - NIGHT', x: 108 }, 612), false);
  assert.equal(cueName('DISPATCHER (V.O.)'), 'DISPATCHER');
});

test('textMentionsName is whole-word and case-insensitive', () => {
  assert.equal(textMentionsName('MIRA laughs.', 'MIRA'), true);
  assert.equal(textMentionsName('MIRACLE on 34th street', 'MIRA'), false);
});
