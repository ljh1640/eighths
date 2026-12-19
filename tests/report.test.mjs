import test from 'node:test';
import assert from 'node:assert/strict';
import { toCSV, toMarkdown, toJSON } from '../src/report.js';
import { runBreakdown } from '../src/agent.js';
import { MockProvider } from '../src/provider.js';
import { loadLayout, loadGolden, goldenResponder } from './helpers.js';

const layout = loadLayout();
const golden = loadGolden();

async function sampleResult() {
  const provider = new MockProvider(goldenResponder(golden));
  return runBreakdown({ layout, pageImages: [], provider, model: 'nvidia/Nemotron-3.5-Super-VL', sourceName: 'sample-script.pdf' });
}

test('CSV has one row per scene and quotes fields with commas and quotes', async () => {
  const result = await sampleResult();
  const csv = toCSV(result);
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 13);
  assert.match(lines[0], /^Scene #,ID,Heading,INT\/EXT,Location,Time,Eighths,Pages,Page,Synopsis,Cast/);
  assert.match(lines[1], /^1,1,EXT\. BUS DEPOT - NIGHT,EXT,BUS DEPOT,NIGHT,3\/8,0\.375,2,/);
  assert.match(lines[1], /,MIRA,,THERMOS; WRISTWATCH; SIGN,/);

  const tricky = { scenes: [{ ...result.scenes[0], synopsis: 'He said "go", then left', cast: [] }], meta: result.meta };
  assert.match(toCSV(tricky), /"He said ""go"", then left"/);
});

test('Markdown report contains the checks, breakdown, schedule and cast days', async () => {
  const result = await sampleResult();
  const md = toMarkdown(result);
  for (const heading of ['## Self-checks', '## Breakdown', '## Elements by scene', '## Stripboard schedule', '## Cast days', '## What if?', '## Special units']) {
    assert.ok(md.includes(heading), heading);
  }
  assert.match(md, /12 scenes · 5 4\/8 pages \(5\.50\)/);
  assert.match(md, /Day 1 — 3 7\/8/);
  assert.match(md, /Stunts: scene 7|Stunts: scenes 7/);
});

test('JSON export round-trips', async () => {
  const result = await sampleResult();
  const back = JSON.parse(toJSON(result));
  assert.equal(back.scenes.length, 12);
  assert.equal(back.meta.totalEighths, 44);
});
