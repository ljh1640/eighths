// End-to-end CLI test against a local stand-in for the Token Factory HTTP API:
// the real CLI, real NebiusProvider HTTP client, real PyMuPDF PDF rendering and
// the real core modules run; only the remote model is replaced by the golden
// answers (see tests/helpers.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, loadGolden, goldenPageJson, parsePrompt } from './helpers.js';

const golden = loadGolden();

function startStandIn() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const json = JSON.parse(body);
        const { page, isContinuation } = parsePrompt(json.messages);
        const reply = isContinuation ? { continuing: false, add: {}, notes: '' } : goldenPageJson(golden, page - 1);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'standin-1',
          model: json.model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(reply) } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

function runCli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['cli/eighths.mjs', ...args], { cwd: ROOT, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, out, err }));
  });
}

test('CLI runs a prepared layout end to end over HTTP and writes run.json, breakdown.csv, report.md', async () => {
  const { server, port } = await startStandIn();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eighths-cli-'));
  try {
    const res = await runCli(['--prepared', 'docs/demo', '--out', out, '--title', 'The Last Bus Home', '--quiet'], {
      NEBIUS_API_KEY: 'stand-in-key',
      NEBIUS_BASE_URL: `http://127.0.0.1:${port}/v1`,
      TAVILY_API_KEY: '',
    });
    assert.equal(res.code, 0, res.err);
    const run = JSON.parse(fs.readFileSync(path.join(out, 'run.json'), 'utf8'));
    assert.equal(run.meta.provider, 'Nebius Token Factory');
    assert.equal(run.meta.model, 'nvidia/Nemotron-3.5-Super-VL');
    assert.equal(run.scenes.length, 12);
    assert.equal(run.meta.totalEighths, 44);
    assert.equal(run.usage.requests, 6);
    assert.ok(run.checks.every((c) => c.status === 'pass'));
    assert.equal(run.schedule.dayCount, 2);
    assert.match(fs.readFileSync(path.join(out, 'breakdown.csv'), 'utf8'), /12,12,EXT\. HOSPICE STEPS - DAWN,EXT,HOSPICE STEPS,DAWN,2\/8/);
    assert.match(fs.readFileSync(path.join(out, 'report.md'), 'utf8'), /^# Eighths — breakdown for The Last Bus Home/);
  } finally {
    server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('CLI renders the sample PDF with PyMuPDF and measures the same eighths', async (t) => {
  const probe = spawnSync('python3', ['-c', 'import pymupdf'], { encoding: 'utf8' });
  if (probe.status !== 0) {
    t.skip('PyMuPDF is not installed in this environment');
    return;
  }
  const { server, port } = await startStandIn();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eighths-cli-pdf-'));
  try {
    const res = await runCli(['docs/demo/sample-script.pdf', '--out', out, '--quiet'], {
      NEBIUS_API_KEY: 'stand-in-key',
      NEBIUS_BASE_URL: `http://127.0.0.1:${port}/v1`,
      TAVILY_API_KEY: '',
    });
    assert.equal(res.code, 0, res.err);
    const run = JSON.parse(fs.readFileSync(path.join(out, 'run.json'), 'utf8'));
    assert.equal(run.meta.pageCount, 7);
    assert.equal(run.scenes.length, 12);
    assert.equal(run.meta.totalEighths, 44);
    assert.equal(fs.readdirSync(path.join(out, 'render', 'pages')).length, 7);
  } finally {
    server.close();
    fs.rmSync(out, { recursive: true, force: true });
  }
});
