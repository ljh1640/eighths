// Offline UI preview only: builds docs/demo/run.json from the authored golden
// breakdown with the scripted MockProvider (no model is called). Used to check
// the web app's rendering before a live Nebius run replaces the file.
//
//   node scripts/preview-mock.mjs
//
// The resulting run.json is marked provider "mock" and must not be published
// as a model run; `npm run demo` overwrites it with the live Token Factory run.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBreakdown } from '../src/agent.js';
import { MockProvider } from '../src/provider.js';
import { buildSchedule } from '../src/schedule.js';
import { researchLocations } from '../src/tavily.js';
import { loadGolden, goldenResponder } from '../tests/helpers.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const layout = JSON.parse(fs.readFileSync(path.join(root, 'docs/demo/layout.json'), 'utf8'));
const golden = loadGolden();
const provider = new MockProvider(goldenResponder(golden));
const result = await runBreakdown({ layout, pageImages: [], provider, model: 'mock (offline preview)', sourceName: 'The Last Bus Home' });
result.meta.provider = 'offline preview (MockProvider — not a model run)';
result.schedule = buildSchedule(result.scenes, { maxEighthsPerDay: 32 });
if (process.env.TAVILY_API_KEY) {
  result.locationIntel = await researchLocations({
    locations: result.locations.map((l) => l.location),
    city: 'Gimhae',
    apiKey: process.env.TAVILY_API_KEY,
    onEvent: (e) => console.error(`[tavily] ${e.location}: ${e.status} ${e.detail}`),
  });
}
fs.writeFileSync(path.join(root, 'docs/demo/run.preview.json'), JSON.stringify(result, null, 1));
console.log('Wrote docs/demo/run.preview.json (offline preview)');
