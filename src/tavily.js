// Eighths — Tavily location research (Best Use of Tavily).
// One runtime Tavily search per unique set: permit / practical notes for the
// location a scene will be shot at, with sources the producer can open.

import { TAVILY_BASE_URL } from './schema.js';

export function locationQuery(location, city = '') {
  const clean = String(location || '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const place = city ? `${clean} ${city}` : clean;
  return `film shooting permit location ${place} — public location rules, filming guidelines, local film commission`;
}

function trimContent(text, max = 320) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

async function tavilySearch({ query, apiKey, fetchImpl, maxResults, signal, retries = 1 }) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(`${TAVILY_BASE_URL}/search`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          max_results: maxResults,
          search_depth: 'basic',
          include_answer: false,
          include_images: false,
        }),
        signal,
      });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`Tavily returned ${res.status}: ${text.slice(0, 200)}`);
        err.status = res.status;
        if ([429, 500, 502, 503, 504].includes(res.status) && attempt < retries) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        throw err;
      }
      return JSON.parse(text);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries) break;
    }
  }
  throw lastErr;
}

/**
 * @param {object} args
 * @param {string[]} args.locations unique location names
 * @returns {Promise<{city:string, provider:string, queries: {location:string, query:string, results:{title:string,url:string,content:string,score:number}[]}[]}>}
 */
export async function researchLocations({ locations, city = '', apiKey, fetchImpl = globalThis.fetch, maxResults = 3, signal, onEvent, cache } = {}) {
  if (!apiKey) throw new Error('Tavily API key is missing');
  const queries = [];
  for (const location of locations) {
    const query = locationQuery(location, city);
    const cacheKey = `${city}::${location}`;
    if (cache && cache[cacheKey]) {
      queries.push({ ...cache[cacheKey], cached: true });
      onEvent?.({ step: 'tavily', location, status: 'cache', detail: 'Using a cached result' });
      continue;
    }
    onEvent?.({ step: 'tavily', location, status: 'working', detail: query });
    try {
      const data = await tavilySearch({ query, apiKey, fetchImpl, maxResults, signal });
      const entry = {
        location,
        query,
        results: (data.results ?? []).map((r) => ({
          title: r.title ?? '',
          url: r.url ?? '',
          content: trimContent(r.content),
          score: typeof r.score === 'number' ? r.score : null,
        })),
      };
      if (cache) cache[cacheKey] = entry;
      queries.push(entry);
      onEvent?.({ step: 'tavily', location, status: 'ok', detail: `${entry.results.length} source(s)` });
    } catch (err) {
      const entry = { location, query, results: [], error: String(err?.message ?? err) };
      queries.push(entry);
      onEvent?.({ step: 'tavily', location, status: 'error', detail: entry.error });
    }
  }
  return { provider: 'tavily', city, createdAt: new Date().toISOString(), queries };
}
