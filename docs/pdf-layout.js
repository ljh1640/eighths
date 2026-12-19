// Browser-side PDF reader: renders each page to a JPEG data URL for the vision
// model and builds the same numbered-line layout the Python CLI renderer makes
// (see cli/render_pages.py). pdf.js is vendored under docs/vendor/.

let pdfjsPromise = null;

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('./vendor/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
  }
  return pdfjsPromise;
}

/**
 * @param {ArrayBuffer|Uint8Array} data PDF bytes
 * @returns {Promise<{layout:{pages:object[]}, thumbs:string[]}>}
 */
export async function pdfToPages(data) {
  const pdfjsLib = await loadPdfjs();
  const doc = await pdfjsLib.getDocument({ data: data instanceof Uint8Array ? data : new Uint8Array(data) }).promise;
  const pages = [];
  const thumbs = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    thumbs.push(canvas.toDataURL('image/jpeg', 0.82));

    const tc = await page.getTextContent();
    const view = page.view; // [x0, y0, x1, y1] in PDF points
    const items = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const tx = it.transform;
      items.push({
        str: it.str,
        x: tx[4],
        y: view[3] - tx[5] - (it.height || 10),
        w: it.width || 0,
      });
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x);
    const clusters = [];
    for (const it of items) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(last.y - it.y) <= 3.5) last.items.push(it);
      else clusters.push({ y: it.y, items: [it] });
    }
    const lines = clusters
      .map((cl) => {
        cl.items.sort((a, b) => a.x - b.x);
        let text = '';
        let end = null;
        for (const it of cl.items) {
          if (end != null && it.x - end > 1.5 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
          text += it.str;
          end = it.x + it.w;
        }
        return { y: Math.round(cl.y * 100) / 100, x: Math.round(Math.min(...cl.items.map((i) => i.x)) * 100) / 100, text: text.replace(/\s+/g, ' ').trim() };
      })
      .filter((l) => l.text);
    pages.push({ page: n, width: view[2] - view[0], height: view[3] - view[1], lines });
  }
  return { layout: { pages }, thumbs };
}
