import test from 'node:test';
import assert from 'node:assert/strict';
import { runBreakdown } from '../src/agent.js';
import { MockProvider } from '../src/provider.js';
import { normalizeCastList, normalizeListField } from '../src/schema.js';
import { loadLayout, loadGolden, goldenResponder } from './helpers.js';

const layout = loadLayout();
const golden = loadGolden();

function run(opts = {}) {
  const provider = new MockProvider(goldenResponder(golden, opts.mutate));
  return {
    provider,
    promise: runBreakdown({ layout, pageImages: [], provider, model: 'mock-vl', sourceName: 'sample-script.pdf', options: opts.options }),
  };
}

test('end to end on the sample script: 12 scenes, measured eighths, all checks pass', async () => {
  const { provider, promise } = run();
  const result = await promise;

  assert.equal(result.scenes.length, 12);
  assert.equal(result.meta.totalEighths, 44);

  result.scenes.forEach((s, i) => {
    const g = golden.scenes[i];
    assert.equal(s.sceneNumber, String(g.number));
    assert.equal(s.heading, g.heading);
    assert.equal(s.intExt, g.intExt);
    assert.equal(s.location, g.location);
    assert.equal(s.timeBucket, g.timeBucket);
    assert.equal(s.eighths, g.eighths, `eighths of scene ${g.number}`);
    assert.equal(s.page, g.page);
    assert.deepEqual(s.props, normalizeListField(g.props), `props of scene ${g.number}`);
    assert.deepEqual(s.cast.map((c) => c.name), normalizeCastList(g.cast).map((c) => c.name), `cast of scene ${g.number}`);
    assert.equal(s.recoveredLine, false);
  });

  // The title page is skipped, and every other page was read.
  assert.equal(result.pages[0].role, 'skipped');
  assert.equal(result.pages.filter((p) => p.role === 'scenes').length, 6);
  assert.equal(result.usage.requests, 6);

  for (const c of result.checks) {
    assert.equal(c.status, 'pass', `${c.id}: ${c.detail}`);
  }
  assert.equal(result.unresolvedIssues.length, 0);
  assert.equal(result.castSummary.find((c) => c.name === 'MIRA').scenes.length, 12);
  assert.equal(result.locations.length, 8);
  assert.deepEqual(provider.calls.length, 6);
});

test('a model that misses a scene on the first read gets a repair turn', async () => {
  const { provider, promise } = run({
    mutate(pageIndex, json, ctx) {
      // Page 2 (index 1): drop scene 2 on the first read only.
      if (pageIndex === 1 && ctx.call === 1) {
        json.scenes = json.scenes.filter((s) => s.scene_number !== '2');
      }
      return json;
    },
  });
  const result = await promise;
  assert.equal(result.scenes.length, 12);
  assert.equal(provider.calls.length, 7); // 6 pages + 1 repair turn

  const repairEvent = result.trace.find((e) => e.step === 'repair');
  assert.ok(repairEvent, 'a repair turn was traced');
  assert.equal(repairEvent.page, 2);
  assert.match(result.checks.find((c) => c.id === 'repair').detail, /1 page\(s\) were sent back/);
  assert.match(result.checks.find((c) => c.id === 'slug_coverage').detail, /12\/12/);
  assert.equal(result.checks.find((c) => c.id === 'slug_coverage').status, 'pass');
});

test('a model that never fixes a missed scene ends with flagged checks, not a crash', async () => {
  const { promise } = run({
    options: { maxRepairAttempts: 1 },
    mutate(pageIndex, json) {
      if (pageIndex === 1) json.scenes = json.scenes.filter((s) => s.scene_number !== '2');
      return json;
    },
  });
  const result = await promise;
  assert.equal(result.scenes.length, 11);
  assert.ok(result.unresolvedIssues.some((i) => i.code === 'slug_missed'));
  assert.equal(result.checks.find((c) => c.id === 'slug_coverage').status, 'fail');
  assert.equal(result.checks.find((c) => c.id === 'repair').status, 'warn');
  assert.ok(result.trace.filter((e) => e.step === 'repair').length >= 1);
});

test('invalid JSON on the first read is treated as a repairable failure', async () => {
  let first = true;
  const responder = goldenResponder(golden, (pageIndex, json) => json);
  const provider = new MockProvider((messages) => {
    if (first) {
      first = false;
      return 'Sure! Here is the breakdown: {not valid json';
    }
    return responder(messages);
  });
  const result = await runBreakdown({ layout, pageImages: [], provider, model: 'mock-vl' });
  assert.equal(result.scenes.length, 12);
  assert.ok(result.trace.some((e) => e.step === 'parse_error'));
  assert.equal(provider.calls.length, 7);
});

test('elements seen on a continuation page are folded into the open scene', async () => {
  const smallLayout = {
    pages: [
      {
        page: 1, width: 612, height: 792, lines: [
          { y: 72, x: 108, text: '1. INT. KITCHEN - NIGHT' },
          { y: 96, x: 108, text: 'MIRA opens a drawer.' },
          { y: 120, x: 108, text: 'She lifts out a knife.' },
        ],
      },
      {
        page: 2, width: 612, height: 792, lines: [
          { y: 72, x: 108, text: 'The knife is rusted.' },
          { y: 96, x: 108, text: 'A storm rattles the window.' },
        ],
      },
      {
        page: 3, width: 612, height: 792, lines: [
          { y: 72, x: 108, text: '2. EXT. PORCH - DAWN' },
          { y: 96, x: 108, text: 'Mira steps outside.' },
        ],
      },
    ],
  };
  const provider = new MockProvider((messages) => {
    const last = messages[messages.length - 1].content;
    const text = Array.isArray(last) ? last.map((p) => p.text ?? '').join('') : String(last);
    if (/has no scene heading/i.test(text)) {
      return { continuing: true, add: { props: ['rusted knife'], sound: ['THUNDER'] }, notes: 'Continues scene 1.' };
    }
    if (/page 1 of 3/.test(text)) {
      return { scenes: [{ slug_line: 1, scene_number: '1', heading: 'INT. KITCHEN - NIGHT', synopsis: 'Mira takes a knife.', cast: [{ name: 'MIRA', speaking: false }], props: ['knife'], sound: [], notes: '', evidence: 'drawer' }] };
    }
    return { scenes: [{ slug_line: 1, scene_number: '2', heading: 'EXT. PORCH - DAWN', synopsis: 'Mira steps outside.', cast: [{ name: 'MIRA', speaking: false }], props: [], sound: [], notes: '', evidence: 'steps outside' }] };
  });
  const result = await runBreakdown({ layout: smallLayout, pageImages: [], provider, model: 'mock-vl' });
  assert.equal(result.scenes.length, 2);
  assert.deepEqual(result.scenes[0].props, ['KNIFE', 'RUSTED KNIFE']);
  assert.deepEqual(result.scenes[0].sound, ['THUNDER']);
  assert.deepEqual(result.scenes[0].continuedPages, [2]);
  assert.equal(result.scenes[0].eighths, 16); // from page 1 top to the next heading at the top of page 3
  assert.equal(result.pages[1].role, 'continuation');
});
