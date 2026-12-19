import test from 'node:test';
import assert from 'node:assert/strict';
import { measureScenes, eighthsAt, formatEighths, slugCandidates, endEighth, numberedLines, pageGeometry } from '../src/layout.js';
import { loadLayout, loadGolden } from './helpers.js';

function syntheticLayout() {
  const lines = (ys) => ys.map((y) => ({ y, x: 108, text: 'x' }));
  return {
    pages: [
      { page: 1, width: 612, height: 792, lines: lines([72, 228, 228 + 81, 228 + 162]) },
      { page: 2, width: 612, height: 792, lines: lines([72, 72 + 81]) },
    ],
  };
}

test('geometry: US Letter page has a 648pt usable height', () => {
  assert.deepEqual(pageGeometry({ height: 792 }), { top: 72, bottom: 72, usable: 648, height: 792 });
});

test('the ruler snaps line positions to the eighth-page grid', () => {
  const layout = syntheticLayout();
  assert.equal(eighthsAt(layout, 0, 0), 0); // top of page 1
  assert.equal(eighthsAt(layout, 0, 1), 2); // 156pt -> 1.93 eighths -> 2
  assert.equal(eighthsAt(layout, 1, 0), 8); // top of page 2
  assert.equal(eighthsAt(layout, 1, 1), 9); // one eighth down page 2
});

test('measureScenes takes differences of grid positions, so the sum is exact', () => {
  const layout = syntheticLayout();
  const starts = [
    { pageIndex: 0, lineIndex: 1 },
    { pageIndex: 0, lineIndex: 2 },
    { pageIndex: 0, lineIndex: 3 },
    { pageIndex: 1, lineIndex: 0 },
  ];
  const m = measureScenes(layout, starts);
  assert.deepEqual(m.map((x) => x.eighths), [1, 1, 4, 1]);
  // last scene runs from page 2 top (eighth 8) to the end: last line at y=153 -> pos 729 + 12 = 741 -> 9.15 -> 9
  assert.equal(endEighth(layout), 9);
});

test('formatEighths prints an industry-style label', () => {
  assert.equal(formatEighths(8), '1');
  assert.equal(formatEighths(4), '4/8');
  assert.equal(formatEighths(2), '2/8');
  assert.equal(formatEighths(11), '1 3/8');
  assert.equal(formatEighths(17), '2 1/8');
});

test('slugCandidates finds every heading line with its position', () => {
  const layout = {
    pages: [
      { page: 1, width: 612, height: 792, lines: [{ y: 72, x: 108, text: 'FADE IN:' }] },
      {
        page: 2, width: 612, height: 792, lines: [
          { y: 72, x: 108, text: '1. EXT. BUS DEPOT - NIGHT' },
          { y: 96, x: 108, text: 'Rain falls.' },
          { y: 120, x: 108, text: '2. INT. BUS 47 - NIGHT' },
        ],
      },
    ],
  };
  const c = slugCandidates(layout);
  assert.equal(c.length, 2);
  assert.deepEqual(c[0], { pageIndex: 1, lineIndex: 0, text: '1. EXT. BUS DEPOT - NIGHT' });
  assert.equal(c[1].lineIndex, 2);
});

test('numberedLines labels non-empty lines from L01', () => {
  const text = numberedLines({ lines: [{ text: 'A' }, { text: 'B' }] });
  assert.equal(text, 'L01| A\nL02| B');
});

test('the sample screenplay golden breakdown is measured from the real PDF layout', () => {
  const layout = loadLayout();
  const golden = loadGolden();
  assert.equal(golden.scenes.length, 12);
  const measured = measureScenes(layout, golden.scenes.map((s) => ({ pageIndex: s.pageIndex, lineIndex: s.lineIndex })));
  golden.scenes.forEach((s, i) => {
    assert.equal(s.eighths, measured[i].eighths, `scene ${s.number} eighths`);
    assert.equal(layout.pages[s.pageIndex].lines[s.lineIndex].text, `11. ${s.heading}`.replace('11.', `${s.number}.`));
    assert.equal(s.eighths >= 1, true);
  });
  assert.equal(golden.totalEighths, 44);
  assert.equal(golden.totalEighths, golden.scenes.reduce((a, s) => a + s.eighths, 0));
  assert.equal(layout.pages.length, 7);
});
