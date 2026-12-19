import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJSON, NebiusProvider, ProviderError, ParseError, estimateCostUSD, MockProvider } from '../src/provider.js';
import { researchLocations, locationQuery } from '../src/tavily.js';
import { MODEL_DEFAULT } from '../src/schema.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

test('extractJSON tolerates fences and surrounding prose', () => {
  assert.deepEqual(extractJSON('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJSON('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(extractJSON('Here you go: {"a":{"b":[1,2]}} thanks!'), { a: { b: [1, 2] } });
  assert.throws(() => extractJSON('no json here'), ParseError);
  assert.throws(() => extractJSON(''), ParseError);
});

test('NebiusProvider calls the Token Factory chat/completions endpoint directly', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return jsonResponse({
      id: 'cmpl-1',
      model: MODEL_DEFAULT,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{"scenes":[]}' } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  };
  const provider = new NebiusProvider({ apiKey: 'test-key', fetchImpl });
  const res = await provider.completeJSON([{ role: 'user', content: 'hi' }]);
  assert.deepEqual(res.json, { scenes: [] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.tokenfactory.nebius.com/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key');
  assert.equal(calls[0].body.model, MODEL_DEFAULT);
  assert.deepEqual(calls[0].body.response_format, { type: 'json_object' });
  assert.equal(calls[0].body.max_tokens, 16384); // room for reasoning + JSON
  assert.equal('temperature' in calls[0].body, false); // model's own sampling defaults
  assert.equal(res.usage.prompt_tokens, 100);
});

test('NebiusProvider doubles the output budget once when reasoning leaves the answer empty', async () => {
  const budgets = [];
  let n = 0;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    budgets.push(body.max_tokens);
    n += 1;
    if (n === 1) {
      return jsonResponse({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: 'thinking…' } }], usage: { completion_tokens: 16384 } });
    }
    return jsonResponse({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"ok":true}' } }], usage: {} });
  };
  const provider = new NebiusProvider({ apiKey: 'k', fetchImpl, retryBaseMs: 5 });
  const res = await provider.completeJSON([{ role: 'user', content: 'x' }]);
  assert.deepEqual(budgets, [16384, 32768]);
  assert.deepEqual(res.json, { ok: true });
});

test('NebiusProvider retries 429 and succeeds', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    if (n === 1) return jsonResponse({ error: 'rate limited' }, 429, { 'retry-after': '0' });
    return jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }], usage: {} });
  };
  const provider = new NebiusProvider({ apiKey: 'k', fetchImpl, retryBaseMs: 5 });
  const res = await provider.completeJSON([{ role: 'user', content: 'x' }]);
  assert.equal(n, 2);
  assert.deepEqual(res.json, { ok: true });
});

test('NebiusProvider does not retry an auth error', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    return jsonResponse({ detail: 'invalid api key' }, 401);
  };
  const provider = new NebiusProvider({ apiKey: 'k', fetchImpl, retryBaseMs: 5 });
  await assert.rejects(() => provider.complete([{ role: 'user', content: 'x' }]), (err) => err instanceof ProviderError && err.code === 'auth_error');
  assert.equal(n, 1);
});

test('NebiusProvider drops response_format when the endpoint rejects it', async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.response_format) return jsonResponse({ detail: 'response_format is not supported for this model' }, 400);
    return jsonResponse({ choices: [{ message: { content: '{"ok":1}' } }], usage: {} });
  };
  const provider = new NebiusProvider({ apiKey: 'k', fetchImpl, retryBaseMs: 5 });
  const res = await provider.completeJSON([{ role: 'user', content: 'x' }]);
  assert.equal(bodies.length, 2);
  assert.equal('response_format' in bodies[1], false);
  assert.deepEqual(res.json, { ok: 1 });
});

test('cost estimate uses the published Token Factory prices', () => {
  assert.equal(estimateCostUSD({ prompt_tokens: 1_000_000, completion_tokens: 1_000_000 }, MODEL_DEFAULT), 1.2);
  assert.equal(estimateCostUSD({ prompt_tokens: 10, completion_tokens: 10 }, 'unknown-model'), null);
});

test('MockProvider returns what its responder returns', async () => {
  const p = new MockProvider(() => ({ a: 1 }));
  const res = await p.completeJSON([{ role: 'user', content: 'x' }]);
  assert.deepEqual(res.json, { a: 1 });
  assert.equal(p.calls.length, 1);
});

test('Tavily research issues one runtime search per location and tolerates failures', async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, body, auth: init.headers.Authorization });
    if (body.query.includes('ALLEY')) return new Response('boom', { status: 500 });
    return jsonResponse({ results: [{ title: 'Film permits', url: 'https://example.org/permit', content: 'Applications are filed 1–2 weeks ahead. '.repeat(10), score: 0.9 }] });
  };
  const cache = {};
  const out = await researchLocations({ locations: ['BUS DEPOT', 'ALLEY'], city: 'Gimhae', apiKey: 'tvly-test', fetchImpl, cache });
  assert.equal(requests[0].url, 'https://api.tavily.com/search');
  assert.equal(requests[0].auth, 'Bearer tvly-test');
  assert.equal(requests[0].body.max_results, 3);
  assert.equal(requests[0].body.search_depth, 'basic');
  assert.equal(out.queries.length, 2);
  assert.equal(out.queries[0].results.length, 1);
  assert.ok(out.queries[0].results[0].content.length <= 320);
  assert.ok(out.queries[1].error);
  assert.match(locationQuery('HOSPICE ROOM (NIGHT)', 'Gimhae'), /HOSPICE ROOM Gimhae/);

  const again = await researchLocations({ locations: ['BUS DEPOT'], city: 'Gimhae', apiKey: 'tvly-test', fetchImpl: async () => { throw new Error('should not be called'); }, cache });
  assert.equal(again.queries[0].cached, true);
});
