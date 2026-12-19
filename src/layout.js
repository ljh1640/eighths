// Eighths — layout geometry and the eighth-of-a-page ruler.
//
// A layout is the text geometry of a screenplay PDF as read by a renderer
// (PyMuPDF in the CLI, pdf.js in the browser):
//
//   { pages: [ { page: 1, width: 612, height: 792,
//                lines: [ { y: 72.0, x: 108.0, text: "INT. KITCHEN - NIGHT" }, ... ] } ] }
//
// `y` and `x` are PDF points measured from the top-left corner of the page and
// `lines` holds the non-empty text lines in reading order. Screenplays are
// measured in eighths of a page (1 page = 8/8), from the top of one slug line to
// the top of the next. Positions on that ruler are computed here, not by the
// language model: the model only says which numbered line holds each slug.

import { looksLikeSlug } from './schema.js';

export const TOP_MARGIN = 72; // 1 inch
export const BOTTOM_MARGIN = 72; // 1 inch
export const LINE_HEIGHT = 12; // 12pt Courier

export function pageGeometry(page) {
  const height = Number.isFinite(page?.height) && page.height > 0 ? page.height : 792;
  const usable = Math.max(1, height - TOP_MARGIN - BOTTOM_MARGIN);
  return { top: TOP_MARGIN, bottom: BOTTOM_MARGIN, usable, height };
}

/** Absolute position of a line on the document's scroll, in PDF points. */
export function positionOf(layout, pageIndex, lineIndex) {
  const page = layout.pages[pageIndex];
  const line = page?.lines?.[lineIndex];
  if (!line) return null;
  const { top, usable } = pageGeometry(page);
  return pageIndex * usable + (Number(line.y) - top);
}

/** Position snapped to the eighth-page grid (1/8 page = usable / 8 points). */
export function eighthsAt(layout, pageIndex, lineIndex) {
  const page = layout.pages[pageIndex];
  const pos = positionOf(layout, pageIndex, lineIndex);
  if (pos == null) return null;
  const { usable } = pageGeometry(page);
  return Math.round((pos / usable) * 8);
}

/** Absolute end position of the document: after the last text line. */
export function endPosition(layout) {
  const lastIndex = layout.pages.length - 1;
  const page = layout.pages[lastIndex];
  if (!page || !page.lines.length) return lastIndex > 0 ? lastIndex * pageGeometry(layout.pages[lastIndex - 1]).usable : 0;
  const { top, usable } = pageGeometry(page);
  const lastLine = page.lines[page.lines.length - 1];
  return lastIndex * usable + (Number(lastLine.y) - top) + LINE_HEIGHT;
}

export function endEighth(layout) {
  const lastIndex = layout.pages.length - 1;
  const page = layout.pages[lastIndex];
  if (!page) return 0;
  const { usable } = pageGeometry(page);
  return Math.round((endPosition(layout) / usable) * 8);
}

/**
 * Measure a sorted list of scene starts.
 * @param {object} layout
 * @param {{pageIndex:number, lineIndex:number}[]} starts in document order
 * @returns {{eighths:number, startEighth:number, endEighth:number}[]}
 */
export function measureScenes(layout, starts) {
  const total = endEighth(layout);
  const out = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    const startEighth = eighthsAt(layout, s.pageIndex, s.lineIndex);
    const next = starts[i + 1];
    const endEighth = next ? eighthsAt(layout, next.pageIndex, next.lineIndex) : total;
    const eighths = Math.max(1, (endEighth ?? startEighth + 1) - (startEighth ?? 0));
    out.push({ eighths, startEighth: startEighth ?? 0, endEighth: endEighth ?? 0 });
  }
  return out;
}

/** "3 5/8", "2/8", "4" */
export function formatEighths(n) {
  const whole = Math.floor(n / 8);
  const frac = n % 8;
  if (frac === 0) return `${whole}`;
  return whole === 0 ? `${frac}/8` : `${whole} ${frac}/8`;
}

/** "3 5/8 pages" with a decimal for people who think in decimals. */
export function formatEighthsLong(n) {
  const dec = (n / 8).toFixed(2).replace(/\.00$/, '');
  const frac = n % 8;
  if (frac === 0) return `${n / 8} pages`;
  return `${formatEighths(n)} pages (${dec})`;
}

/** The total length of the script in eighths, ignoring material before the first slug. */
export function scriptLengthEighths(layout, starts) {
  if (!starts.length) return 0;
  const first = eighthsAt(layout, starts[0].pageIndex, starts[0].lineIndex) ?? 0;
  return Math.max(0, endEighth(layout) - first);
}

/** Every line that looks like a scene heading, with its position. */
export function slugCandidates(layout) {
  const out = [];
  layout.pages.forEach((page, pageIndex) => {
    page.lines.forEach((line, lineIndex) => {
      if (looksLikeSlug(line.text)) out.push({ pageIndex, lineIndex, text: line.text.trim() });
    });
  });
  return out;
}

/** Does a page hold any slug line? */
export function pageHasSlug(layout, pageIndex) {
  const page = layout.pages[pageIndex];
  return !!page && page.lines.some((l) => looksLikeSlug(l.text));
}

/** Lines of one page numbered from 1, as shown to the model. */
export function numberedLines(page) {
  return page.lines.map((line, i) => `L${String(i + 1).padStart(2, '0')}| ${line.text}`).join('\n');
}

/** Compact text of a page, for verification checks. */
export function pageText(page) {
  return page.lines.map((l) => l.text).join('\n');
}
