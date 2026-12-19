// Eighths — model providers. The real one calls Nebius Token Factory directly
// (OpenAI-compatible /chat/completions), with no third-party router in between.

import { MODEL_DEFAULT, NEBIUS_BASE_URL } from './schema.js';

export class ProviderError extends Error {
  constructor(message, { status = 0, body = '', retryable = false, code = 'provider_error' } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.body = body;
    this.retryable = retryable;
    this.code = code;
  }
}

export class ParseError extends Error {
  constructor(message, rawText) {
    super(message);
    this.name = 'ParseError';
    this.rawText = rawText;
    this.code = 'invalid_json';
  }
}

/** Pull the first JSON object out of a model reply (tolerates fences and stray prose). */
export function extractJSON(text) {
  if (text && typeof text === 'object') return text;
  const raw = String(text ?? '').trim();
  if (!raw) throw new ParseError('empty reply', raw);
  const attempts = [raw];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) attempts.push(fenced[1].trim());
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) attempts.push(raw.slice(first, last + 1));
  for (const candidate of attempts) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      /* try the next candidate */
    }
  }
  // Balanced-brace scan for replies with prose after the JSON.
  if (first >= 0) {
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = first; i < raw.length; i++) {
      const ch = raw[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === '\\') escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(raw.slice(first, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new ParseError('reply is not valid JSON', raw);
}

const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class NebiusProvider {
  constructor({
    apiKey,
    model = MODEL_DEFAULT,
    baseUrl = NEBIUS_BASE_URL,
    fetchImpl = globalThis.fetch,
    // Nemotron 3.5 Super VL recommends its own sampling defaults (vision: temperature 0.6, top_p 0.95);
    // we only send a temperature when the caller sets one explicitly.
    temperature = null,
    // Reasoning tokens share the output budget with the answer, so leave generous room.
    maxTokens = 16384,
    timeoutMs = 180000,
    maxRetries = 3,
    jsonMode = true,
    retryBaseMs = 1000,
  } = {}) {
    if (!apiKey) throw new ProviderError('Nebius Token Factory API key is missing', { code: 'missing_api_key' });
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchImpl = fetchImpl;
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.jsonMode = jsonMode;
    this.retryBaseMs = retryBaseMs;
  }

  async complete(messages, { maxTokens, temperature, jsonMode } = {}) {
    const temp = temperature ?? this.temperature;
    const body = {
      model: this.model,
      messages,
      max_tokens: maxTokens ?? this.maxTokens,
    };
    if (temp != null) body.temperature = temp;
    const useJson = jsonMode ?? this.jsonMode;
    if (useJson) body.response_format = { type: 'json_object' };

    let lastError = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const started = Date.now();
      try {
        const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const textBody = await res.text();
        if (!res.ok) {
          // Some deployments reject response_format: retry once without it.
          if (res.status === 400 && body.response_format && /response_format|json_object|structured/i.test(textBody)) {
            delete body.response_format;
            attempt--;
            continue;
          }
          const retryable = RETRY_STATUS.has(res.status);
          const err = new ProviderError(`Nebius Token Factory returned ${res.status}`, {
            status: res.status,
            body: textBody.slice(0, 500),
            retryable,
            code: res.status === 401 || res.status === 403 ? 'auth_error' : 'http_error',
          });
          if (res.status === 401 || res.status === 403) throw err;
          lastError = err;
          if (!retryable || attempt === this.maxRetries) throw err;
          const retryAfter = Number(res.headers.get('retry-after'));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : this.retryBaseMs * 2 ** attempt;
          await sleep(Math.min(wait, 20000));
          continue;
        }
        let data;
        try {
          data = JSON.parse(textBody);
        } catch {
          throw new ProviderError('Nebius Token Factory returned a non-JSON body', { status: res.status, body: textBody.slice(0, 500) });
        }
        const choice = data.choices?.[0];
        let content = choice?.message?.content ?? '';
        if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
        // A reasoning model can spend the whole output budget thinking: double the budget once.
        if (!String(content).trim() && choice?.finish_reason === 'length' && body.max_tokens < 32768 && attempt < this.maxRetries) {
          body.max_tokens = Math.min(32768, body.max_tokens * 2);
          attempt--;
          continue;
        }
        return {
          content,
          reasoning: choice?.message?.reasoning_content ?? null,
          usage: data.usage ?? {},
          model: data.model || this.model,
          finishReason: choice?.finish_reason ?? null,
          requestId: data.id ?? null,
          latencyMs: Date.now() - started,
        };
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof ProviderError && (err.status === 401 || err.status === 403)) throw err;
        const isAbort = err?.name === 'AbortError';
        const network = err instanceof TypeError || /fetch failed|network|ECONN|ETIMEDOUT/i.test(String(err?.message));
        const retryable = isAbort || network || (err instanceof ProviderError && err.retryable);
        lastError = err instanceof ProviderError ? err : new ProviderError(isAbort ? 'Nebius Token Factory request timed out' : `network error: ${err?.message ?? err}`, { retryable, code: isAbort ? 'timeout' : 'network_error' });
        if (!retryable || attempt === this.maxRetries) throw lastError;
        await sleep(Math.min(this.retryBaseMs * 2 ** attempt, 20000));
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError ?? new ProviderError('Nebius Token Factory request failed');
  }

  /** Call the model and parse the JSON object it returns. */
  async completeJSON(messages, opts = {}) {
    const res = await this.complete(messages, opts);
    const json = extractJSON(res.content);
    return { ...res, json };
  }
}

/** Deterministic provider for tests and offline dry runs. Never calls a network. */
export class MockProvider {
  constructor(responder) {
    this.responder = typeof responder === 'function' ? responder : () => responder;
    this.calls = [];
  }

  async complete(messages, opts = {}) {
    const index = this.calls.length;
    this.calls.push({ messages, opts });
    const reply = await this.responder(messages, index, opts);
    const content = typeof reply === 'string' ? reply : JSON.stringify(reply);
    return {
      content,
      reasoning: null,
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      model: 'mock',
      finishReason: 'stop',
      requestId: `mock-${index}`,
      latencyMs: 0,
    };
  }

  async completeJSON(messages, opts = {}) {
    const res = await this.complete(messages, opts);
    const json = extractJSON(res.content);
    return { ...res, json };
  }
}

/** Token Factory list prices used for a run-cost estimate (USD). */
export const PRICING_PER_MILLION = {
  [MODEL_DEFAULT]: { input: 0.3, output: 0.9, cachedInput: 0.06 },
};

export function estimateCostUSD(usage, model = MODEL_DEFAULT) {
  const price = PRICING_PER_MILLION[model];
  if (!price) return null;
  const input = usage?.prompt_tokens ?? usage?.input_tokens ?? 0;
  const output = usage?.completion_tokens ?? usage?.output_tokens ?? 0;
  const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return (Math.max(0, input - cached) * price.input + cached * price.cachedInput + output * price.output) / 1_000_000;
}
