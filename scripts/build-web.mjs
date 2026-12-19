// Copies the shared core modules into docs/core/ so GitHub Pages can serve
// the exact same code the CLI and tests use.
//
//   node scripts/build-web.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const srcDir = path.join(root, 'src');
const outDir = path.join(root, 'docs', 'core');

fs.mkdirSync(outDir, { recursive: true });
const files = fs.readdirSync(srcDir).filter((f) => f.endsWith('.js'));
for (const f of files) {
  fs.copyFileSync(path.join(srcDir, f), path.join(outDir, f));
}
console.log(`Copied ${files.length} core module(s) to docs/core: ${files.join(', ')}`);
