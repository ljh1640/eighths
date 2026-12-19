#!/usr/bin/env node
// Eighths CLI — read a screenplay PDF (or a prepared layout) and write the breakdown.
//
//   NEBIUS_API_KEY=... node cli/eighths.mjs script.pdf --out out/
//   NEBIUS_API_KEY=... TAVILY_API_KEY=... node cli/eighths.mjs script.pdf --out out/ --tavily --city Gimhae
//   node cli/eighths.mjs --prepared docs/demo --out docs/demo --tavily --city Gimhae --keys-from-env
//
// The model runs on Nebius Token Factory (nvidia/Nemotron-3.5-Super-VL by default).
// No third-party router is involved: requests go straight to
// https://api.tokenfactory.nebius.com/v1/chat/completions.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBreakdown } from '../src/agent.js';
import { NebiusProvider } from '../src/provider.js';
import { buildSchedule } from '../src/schedule.js';
import { toCSV, toMarkdown } from '../src/report.js';
import { researchLocations } from '../src/tavily.js';
import { MODEL_DEFAULT } from '../src/schema.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(here);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else {
        args[key] = next;
        i++;
      }
    } else args._.push(a);
  }
  return args;
}

function usage() {
  console.log(`Eighths — AI script breakdown on Nebius Token Factory

Usage:
  node cli/eighths.mjs <script.pdf> [options]
  node cli/eighths.mjs --prepared <dir> [options]

Options:
  --out <dir>          where to write run.json, breakdown.csv, report.md (default ./eighths-out)
  --prepared <dir>     use an existing layout.json + pages/ (skips PDF rendering)
  --model <id>         Token Factory model id (default ${MODEL_DEFAULT})
  --max-repair <n>     repair turns per page (default 2)
  --max-eighths <n>    eighths per shoot day for the schedule (default 32 = 4 pages)
  --tavily             run Tavily location research (needs TAVILY_API_KEY)
  --city <name>        city to add to the Tavily location queries
  --title <name>       title recorded in run.json (default: the file name)
  --dpi <n>            page image resolution (default 110)
  --quiet              only print the final summary

Environment:
  NEBIUS_API_KEY       required — create one at https://tokenfactory.nebius.com
  TAVILY_API_KEY       only with --tavily — create one at https://app.tavily.com
  NEBIUS_BASE_URL      optional override, only for local tests (defaults to Nebius Token Factory)`);
}

function dataUrlFromFile(file) {
  const buf = fs.readFileSync(file);
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

function loadPrepared(dir) {
  const layoutPath = path.join(dir, 'layout.json');
  if (!fs.existsSync(layoutPath)) throw new Error(`No layout.json in ${dir}`);
  const layout = JSON.parse(fs.readFileSync(layoutPath, 'utf8'));
  const pageImages = layout.pages.map((_, i) => {
    const f = path.join(dir, 'pages', `page-${String(i + 1).padStart(2, '0')}.jpg`);
    return fs.existsSync(f) ? dataUrlFromFile(f) : null;
  });
  return { layout, pageImages };
}

function renderPdf(pdfPath, outDir, dpi) {
  const script = path.join(here, 'render_pages.py');
  const res = spawnSync('python3', [script, pdfPath, outDir, '--dpi', String(dpi)], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`PDF rendering failed: ${res.stderr || res.stdout}`);
  }
  return loadPrepared(outDir);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return 0;
  }
  const quiet = !!args.quiet;
  const outDir = path.resolve(args.out || 'eighths-out');
  const model = args.model || MODEL_DEFAULT;
  const maxRepairAttempts = args['max-repair'] != null ? Number(args['max-repair']) : 2;
  const maxEighthsPerDay = args['max-eighths'] != null ? Number(args['max-eighths']) : 32;

  let preparedDir = null;
  let sourceName = args.title || 'screenplay.pdf';
  if (args.prepared) {
    preparedDir = path.resolve(args.prepared);
    sourceName = args.title || path.basename(preparedDir);
  } else if (args._.length) {
    const input = path.resolve(args._[0]);
    if (fs.statSync(input).isDirectory()) preparedDir = input;
    else {
      sourceName = args.title || path.basename(input);
      const renderDir = path.join(outDir, 'render');
      fs.mkdirSync(renderDir, { recursive: true });
      if (!quiet) console.error(`Rendering ${sourceName} → ${renderDir}`);
      preparedDir = renderDir;
      const prepared = renderPdf(input, renderDir, args.dpi ? Number(args.dpi) : 110);
      await runWith(prepared, { args, outDir, model, maxRepairAttempts, maxEighthsPerDay, sourceName, quiet });
      return 0;
    }
  } else {
    usage();
    return 1;
  }

  const prepared = loadPrepared(preparedDir);
  await runWith(prepared, { args, outDir, model, maxRepairAttempts, maxEighthsPerDay, sourceName, quiet });
  return 0;
}

async function runWith(prepared, { args, outDir, model, maxRepairAttempts, maxEighthsPerDay, sourceName, quiet }) {
  const apiKey = process.env.NEBIUS_API_KEY;
  if (!apiKey) {
    console.error('NEBIUS_API_KEY is not set. Create a key at https://tokenfactory.nebius.com and run:\n  NEBIUS_API_KEY=... node cli/eighths.mjs <script.pdf>');
    process.exit(2);
  }
  // NEBIUS_BASE_URL exists only for local stand-in servers in tests; it defaults to Token Factory.
  const provider = new NebiusProvider({ apiKey, model, baseUrl: process.env.NEBIUS_BASE_URL || undefined });
  const onEvent = quiet
    ? undefined
    : (e) => {
        const page = e.page ? `p${e.page}` : '';
        console.error(`[${e.step}${page ? ' ' + page : ''}] ${e.detail ?? ''}`);
      };

  const result = await runBreakdown({
    layout: prepared.layout,
    pageImages: prepared.pageImages,
    provider,
    model,
    sourceName,
    options: { maxRepairAttempts },
    onEvent,
  });

  result.schedule = buildSchedule(result.scenes, { maxEighthsPerDay });

  if (args.tavily) {
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!tavilyKey) {
      console.error('TAVILY_API_KEY is not set — skipping Tavily location research.');
    } else {
      if (!quiet) console.error(`[tavily] researching ${result.locations.length} location(s)…`);
      result.locationIntel = await researchLocations({
        locations: result.locations.map((l) => l.location),
        city: args.city || '',
        apiKey: tavilyKey,
        onEvent,
      });
    }
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'run.json'), JSON.stringify(result, null, 1));
  fs.writeFileSync(path.join(outDir, 'breakdown.csv'), toCSV(result));
  fs.writeFileSync(path.join(outDir, 'report.md'), toMarkdown(result, { schedule: result.schedule }));
  if (result.locationIntel) fs.writeFileSync(path.join(outDir, 'location-intel.json'), JSON.stringify(result.locationIntel, null, 1));

  console.log('');
  console.log(`Eighths — ${sourceName}`);
  console.log(`  model        ${model} (Nebius Token Factory)`);
  console.log(`  scenes       ${result.scenes.length} across ${result.meta.pageCount} pages`);
  console.log(`  length       ${result.meta.totalEighths}/8 pages`);
  console.log(`  locations    ${result.locations.length} · cast ${result.castSummary.length}`);
  console.log(`  schedule     ${result.schedule.dayCount} shoot day(s) at ≤ ${maxEighthsPerDay}/8 per day`);
  console.log(`  model calls  ${result.usage.requests} · ${result.usage.prompt_tokens} in / ${result.usage.completion_tokens} out tokens${result.usage.costUSD != null ? ` (~$${result.usage.costUSD.toFixed(4)})` : ''}`);
  for (const c of result.checks) console.log(`  [${c.status.toUpperCase()}] ${c.label} — ${c.detail}`);
  console.log(`  wrote ${path.join(outDir, 'run.json')}, breakdown.csv, report.md`);
}

main().then((code) => process.exit(code ?? 0)).catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
