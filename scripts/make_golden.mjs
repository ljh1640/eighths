// Fills in the eighth-page values of the authored golden breakdown using the
// same ruler the agent uses (src/layout.js), so the golden file and the live
// run are measured identically.
//
//   node scripts/make_golden.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureScenes, formatEighths } from '../src/layout.js';
import { parseHeading } from '../src/schema.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const layout = JSON.parse(fs.readFileSync(path.join(root, 'docs/demo/layout.json'), 'utf8'));
const source = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sample-golden.source.json'), 'utf8'));

const starts = source.scenes.map((s) => ({ pageIndex: s.position.pageIndex, lineIndex: s.position.lineIndex }));
const measured = measureScenes(layout, starts);

const scenes = source.scenes.map((s, i) => {
  const parsed = parseHeading(s.heading);
  const actualLine = layout.pages[s.position.pageIndex].lines[s.position.lineIndex]?.text ?? '';
  if (!actualLine.includes(s.heading)) {
    throw new Error(`Golden scene ${s.number}: line at ${s.position.pageIndex}:${s.position.lineIndex} is "${actualLine}", expected heading "${s.heading}"`);
  }
  return {
    number: s.number,
    heading: s.heading,
    headingLine: actualLine,
    intExt: parsed.intExt,
    location: parsed.location,
    timeOfDay: parsed.timeOfDay,
    timeBucket: parsed.timeBucket,
    pageIndex: s.position.pageIndex,
    lineIndex: s.position.lineIndex,
    page: s.position.pageIndex + 1,
    eighths: measured[i].eighths,
    synopsis: s.synopsis,
    cast: s.cast,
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
  };
});

const totalEighths = scenes.reduce((a, s) => a + s.eighths, 0);
const golden = {
  title: source.title,
  note: 'Authored from the screenplay source in scripts/build_sample.py; eighths measured on the PDF layout by src/layout.js.',
  pageCount: layout.pages.length,
  sceneCount: scenes.length,
  totalEighths,
  scenes,
};

const outPath = path.join(root, 'tests/fixtures/sample-golden.json');
fs.writeFileSync(outPath, JSON.stringify(golden, null, 1) + '\n');
console.log(`Wrote ${outPath}: ${scenes.length} scenes, total ${totalEighths}/8 (${(totalEighths / 8).toFixed(2)} pages)`);
for (const s of scenes) {
  console.log(`  #${String(s.number).padStart(2)} p.${s.page} ${formatEighths(s.eighths).padStart(5)}  ${s.heading}`);
}
