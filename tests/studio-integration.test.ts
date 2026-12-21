import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AIHandler, PROVIDER_PROFILES, allowAllPolicy, blocklistPolicy, classify, envConnection, literalKeySource,
  mcpServerAllowlistPolicy, mergeUsage, transportCapabilities,
  type CallInfo, type CallRecord, type Connection, type HandlerOptions,
} from '../src/index.js';
import { chatReq, jsonResponse, mockFetch, ndjsonResponse, sseResponse, streamingResponse } from './helpers.js';

const handler = (options: Partial<HandlerOptions> = {}) => new AIHandler({
  keySource: literalKeySource(), policy: allowAllPolicy(), retry: { maxAttempts: 1 }, ...options,
});
const local: Connection = { id: 'pinned', provider: 'openai-compat', baseUrl: 'https://host.test/v1' };
const ollama: Connection = { id: 'local', provider: 'ollama' };
const ok = () => jsonResponse({ choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }] });
afterEach(() => vi.restoreAllMocks());

describe('Studio connection contract', () => {
  it('uses the pinned connection for retries, discovery, health and embeddings', async () => {
    expect(transportCapabilities.connectionFetch).toBe(true);
    expect(AIHandler.supportsConnectionFetch).toBe(true);
    const fallback = vi.fn();
    const pinned = vi.fn().mockResolvedValueOnce(jsonResponse({}, 503)).mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(jsonResponse({ data: [] })).mockResolvedValueOnce(jsonResponse({ data: [] }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ index: 0, embedding: [1] }] }));
    const seen: CallInfo[] = [];
    const h = handler({ fetch: fallback, retry: { baseDelayMs: 0 }, hooks: { async beforeCall(info) { seen.push(info); } } });
    const conn = { ...local, fetch: pinned, headers: { Authorization: 'Bearer abcde' } };
    await h.chat(conn, chatReq({ metadata: { key: 'abcde' } }));
    await h.listModels(conn);
    expect((await h.testConnection(conn)).ok).toBe(true);
    await h.embed(conn, { model: 'm', input: 'hi' });
    expect(pinned.mock.calls.map(([url]) => url)).toEqual(['chat/completions', 'chat/completions', 'models', 'models', 'embeddings'].map(path => local.baseUrl + '/' + path));
    expect(fallback).not.toHaveBeenCalled();
    expect(JSON.stringify(seen)).not.toContain('abcde');
    for (const info of seen) {
      expect(info.connection).not.toHaveProperty('fetch');
      expect(info.resolved).not.toHaveProperty('fetch');
    }
  });

  it('keeps signed requests on the selected transport', async () => {
    const transport = vi.fn(async (_input: RequestInfo | URL) => ok());
    const h = handler({ keySource: { async resolve() {
      return { ok: true, apiKey: null, authorize: async request => {
        request.headers.set('x-signed', 'yes');
        return request;
      } };
    } } });
    await h.chat({ ...local, fetch: transport }, chatReq());
    expect(transport.mock.calls[0]?.[0]).toBeInstanceOf(Request);
    expect((transport.mock.calls[0]?.[0] as Request).headers.get('x-signed')).toBe('yes');
  });

  it.each([200, 401])('masks signer echoes in diagnostics on HTTP %i', async status => {
    const records: CallRecord[] = [];
    const h = handler({
      telemetry: { record(record) { records.push(record); } },
      keySource: { async resolve() {
        return { ok: true, apiKey: null, authorize: async request => {
          request.headers.set('authorization', 'Bearer local-pin');
          return request;
        } };
      } },
    });
    const res = status === 200 ? ok() : jsonResponse({ error: 'local-pin' }, status);
    res.headers.set('RateLimit', '"local-pin";r=1');
    res.headers.set('RateLimit-Policy', '"local-pin";qu="local-pin"');
    res.headers.set('x-request-id', 'local-pin');
    mockFetch(res);
    const result = await h.chat(local, chatReq({ metadata: { refreshToken: 'hidden' } })).catch(error => error);
    expect(result.rateLimit.policies[0].remaining).toBe(1);
    expect(records).toHaveLength(1);
    expect(JSON.stringify([records, result])).not.toMatch(/local-pin|hidden/);
  });

  it('keeps short keys and truncated echoes out of both error paths', async () => {
    const records: CallRecord[] = [];
    const h = handler({ telemetry: { record(r) { records.push(r); } } });
    const key = 'Z8pQ';
    mockFetch(jsonResponse({ error: 'x'.repeat(187) + key + ' ' + key }, 401));
    const error = await h.chat({ ...local, keyRef: { kind: 'literal', value: key } }, chatReq()).catch(e => e);
    expect(error.kind).toBe('auth');
    expect(error.raw).not.toContain('Z8');
    expect(error.message).not.toContain(key);
    expect(JSON.stringify(records)).not.toContain(key);
  });

  it('extracts nested context errors before truncating, without treating unrelated context as overflow', () => {
    const error = classify(400, JSON.stringify({ error: JSON.stringify({ padding: ' '.repeat(300), message: 'request exceeds the available context size' }) }));
    expect(error.kind).toBe('context_length');
    expect(error.message).toBe('HTTP 400: request exceeds the available context size');
    expect(classify(400, 'unknown context parameter').kind).toBe('invalid_request');
  });

  it('supports explicit server configuration without leaking the OpenAI default across providers', () => {
    expect(() => envConnection({ env: {}, strict: true })).toThrow(/AI_PROVIDER/);
    expect(() => envConnection({ env: { AI_PROVIDER: 'openai' }, strict: true })).toThrow(/AI_MODEL/);
    expect(() => envConnection({ env: { AI_PROVIDER: 'openai', AI_MODEL: 'm' }, strict: true })).toThrow(/AI_KEY_ENV/);
    expect(envConnection({ env: { AI_PROVIDER: 'ollama', AI_MODEL: 'm' }, strict: true }).connection.keyRef).toEqual({ kind: 'none' });
    expect(envConnection({ env: { AI_PROVIDER: 'anthropic' } }).connection.keyRef).toEqual({ kind: 'env', name: 'ANTHROPIC_API_KEY' });
    expect(() => envConnection({ env: { AI_PROVIDER: 'opena', AI_MODEL: 'm', AI_BASE_URL: local.baseUrl }, strict: true })).toThrow();
  });

  it('isolates failing pricing, telemetry and hooks from a successful generation', async () => {
    const afterCall = vi.fn();
    const { calls } = mockFetch(ok());
    const h = handler({ pricing() { throw Error(); }, hooks: { afterCall }, telemetry: { record() { throw Error(); } } });
    expect((await h.chat(local, chatReq())).text).toBe('answer');
    expect(calls).toHaveLength(1);
    expect(afterCall).toHaveBeenCalledTimes(1);
  });

  it('prevents passthrough model and MCP substitutions and stateful policy drift', async () => {
    const { calls } = mockFetch();
    const policy = blocklistPolicy([/forbidden/g]);
    for (let i = 0; i < 2; i++) expect(policy.checkModel('local', 'forbidden').allowed).toBe(false);
    const h = handler({ policy: mcpServerAllowlistPolicy(['https://tools.test']) });
    for (const providerOptions of [{ model: 'other' }, { tools: [{ type: 'mcp' }] }, { mcp_servers: [] }]) {
      await expect(h.chat(local, chatReq({ providerOptions }))).rejects.toMatchObject({ kind: 'invalid_request' });
    }
    await expect(h.chat(local, chatReq({ mcpServers: [{ name: 't', url: 'https://tools.test.other/' }] }))).rejects.toMatchObject({ kind: 'policy_blocked' });
    expect(calls).toHaveLength(0);
  });

  it('records throwing policy callbacks and canceled embeddings once', async () => {
    const records: CallRecord[] = [];
    const telemetry = { record(r: CallRecord) { records.push(r); } };
    const h = handler({ telemetry, policy: { checkModel() { throw Error('policy'); } } });
    await expect(h.chat(local, chatReq())).rejects.toMatchObject({ kind: 'policy_blocked' });
    const canceled = AbortSignal.abort('stop');
    await expect(handler({ telemetry }).embed(ollama, { model: 'm', input: 'hi', signal: canceled })).rejects.toMatchObject({ kind: 'canceled' });
    expect(records.map(r => r.finishReason)).toEqual(['error', 'canceled']);
  });
});

describe('catalog and embedding integrity', () => {
  it('can fetch loaded status without probing every model and use a cheap health check', async () => {
    const tags = () => jsonResponse({ models: [{ name: 'a', digest: 'rev' }, { model: 'b' }] });
    const { calls } = mockFetch(tags(), jsonResponse({ models: [{ name: 'b' }] }), tags(), tags(), jsonResponse({}, 404));
    const h = handler();
    const options = { details: false, includeLoaded: true };
    expect(await h.listModels(ollama, options)).toMatchObject([{ id: 'a', loaded: false, revision: 'rev' }, { id: 'b', loaded: true }]);
    expect((await h.testConnection(ollama)).ok).toBe(true);
    expect((await h.listModels(ollama, options))[0]?.loaded).toBeUndefined();
    expect(calls.map(c => c.url.split('/').pop())).toEqual(['tags', 'ps', 'tags', 'tags', 'ps']);
  });

  it('follows only same-endpoint catalog cursors and rejects repeated cursors', async () => {
    const { calls } = mockFetch(
      jsonResponse({ models: [{ name: 'models/a' }], nextPageToken: 'a&b' }),
      jsonResponse({ models: [{ name: 'models/b', version: '2' }] }),
      jsonResponse({ data: [{ id: 'x' }], has_more: true, last_id: 'x' }),
      jsonResponse({ data: [{ id: 'y' }], has_more: true, last_id: 'x' }),
    );
    expect(await handler().listModels({ id: 'g', provider: 'google', keyRef: { kind: 'none' } })).toMatchObject([{ id: 'a' }, { id: 'b', revision: '2' }]);
    expect(calls[1]?.url).toContain('?pageToken=a%26b');
    await expect(handler().listModels({ id: 'a', provider: 'anthropic', keyRef: { kind: 'none' } })).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(calls[3]?.url).toContain('?after_id=x');
  });

  it('propagates cancellation through best-effort model details', async () => {
    const cancel = new AbortController();
    mockFetch(jsonResponse({ models: [{ name: 'model' }] }), call => {
      const res = streamingResponse([], { signal: call.signal, hangUntilAbort: true });
      cancel.abort('user');
      return res;
    });
    await expect(handler().listModels(ollama, { signal: cancel.signal })).rejects.toMatchObject({ kind: 'canceled' });
  });

  it('does not claim health for unsupported or malformed catalogs', async () => {
    const { calls } = mockFetch(jsonResponse({ error: 'offline' }));
    expect((await handler().testConnection({ ...local, provider: 'perplexity', keyRef: { kind: 'none' } })).ok).toBe(false);
    expect((await handler().testConnection(local)).ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it.each([
    [local, { data: [{ index: 1, embedding: [1] }, { index: 1, embedding: [2] }] }],
    [local, { data: [{ embedding: [1] }] }],
    [ollama, { embeddings: [[1], [2, 3]] }],
    [ollama, { embeddings: [[1], ['bad']] }],
  ] as const)('rejects corrupt batches for %o', async (connection, data) => {
    mockFetch(jsonResponse(data));
    await expect(handler().embed(connection, { model: 'm', input: ['a', 'b'] })).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('response integrity and usage', () => {
  it.each([
    [local, sseResponse([{ error: { code: 429, message: 'busy' } }]), 'rate_limit'],
    [ollama, ndjsonResponse([{ error: 'model test not found' }]), 'not_found'],
    [{ id: 'g', provider: 'google', keyRef: { kind: 'none' } }, jsonResponse({ error: { code: 403, message: 'denied' } }), 'auth'],
    [{ ...local, protocol: 'responses' }, jsonResponse({ status: 'cancelled' }), 'canceled'],
    [{ ...local, protocol: 'responses' }, jsonResponse({ status: 'failed', error: { type: 'not_found' } }), 'not_found'],
    [local, new Response('login page'), 'invalid_response'],
  ] as const)('rejects in-band failure for %o', async (connection, response, kind) => {
    mockFetch(response);
    await expect(handler().chat(connection, chatReq())).rejects.toMatchObject({ kind });
  });

  it('preserves private continuation IDs and reports only public diagnostics', async () => {
    const records: CallRecord[] = [];
    const h = handler({ telemetry: { record(r) { records.push(r); } } });
    const response = { id: 'private-id', status: 'completed', model: 'm-2', output: [
      { type: 'reasoning', encrypted_content: 'private-state' },
      { type: 'message', content: [{ type: 'output_text', text: 'answer' }] },
    ], usage: { input_tokens: 10, output_tokens: 7, output_tokens_details: { reasoning_tokens: 4 } } };
    const { calls } = mockFetch(jsonResponse(response, 200, { 'x-request-id': 'rid' }), jsonResponse(response));
    const conn = { ...local, protocol: 'responses' as const };
    const first = await h.chat(conn, chatReq({ providerOptions: { store: true } }));
    expect(first).toMatchObject({ returnedModel: 'm-2', requestId: 'rid', usage: { reasoningTokens: 4, outputTokens: 7 } });
    await h.chat(conn, chatReq({ providerOptions: { previous_response_id: first.providerState?.responseId } }));
    expect(calls[1]?.body).toMatchObject({ previous_response_id: 'private-id' });
    expect(records[0]).toMatchObject({ model: 'test-model', returnedModel: 'm-2', requestId: 'rid' });
    expect(JSON.stringify(records)).not.toContain('private-');
  });

  it('preserves reported cache zeroes across an agent run without inventing missing values', () => {
    expect(mergeUsage({ estimated: false, cachedInputTokens: 0, cacheWriteTokens: 1 }, { estimated: false, cacheWriteTokens: 3, reasoningTokens: 2 }))
      .toEqual({ estimated: false, cachedInputTokens: 0, cacheWriteTokens: 4, reasoningTokens: 2 });
  });

  it('never replays a stream after generated media has been delivered', async () => {
    const { calls } = mockFetch(sseResponse([{ choices: [{ delta: { images: [{ url: 'https://host.test/image' }] } }] }, { error: { code: 500 } }]), ok());
    await expect(handler({ retry: { baseDelayMs: 0 } }).chat(local, chatReq())).rejects.toMatchObject({ kind: 'server' });
    expect(calls).toHaveLength(1);
  });
});

describe('second review', () => {
  it('rejects a missing cloud credential and a custom endpoint without an explicit key variable', async () => {
    const { calls } = mockFetch();
    await expect(handler().chat({ id: 'o', provider: 'openai' }, chatReq())).rejects.toMatchObject({ kind: 'key_unavailable' });
    expect(() => envConnection({ env: { AI_BASE_URL: local.baseUrl } })).toThrow(/AI_KEY_ENV/);
    expect(calls).toHaveLength(0);
  });

  it('redacts escaped metadata, allowlists request IDs and retains the final retry hint', async () => {
    const records: CallRecord[] = [];
    const secret = 'quote"fixture';
    mockFetch(jsonResponse({}, 429, { 'retry-after': '1', 'request-id': 'rid-1' }));
    const h = handler({ telemetry: { record(r) { records.push(r); } } });
    await expect(h.chat({ ...local, keyRef: { kind: 'literal', value: secret } }, chatReq({ metadata: { value: secret } })))
      .rejects.toMatchObject({ kind: 'rate_limit', requestId: 'rid-1', retryAfterMs: 1000 });
    expect(records[0]).toMatchObject({ requestId: 'rid-1', metadata: { value: '[REDACTED]' } });
  });

  it('replays private Ollama thinking only for matching tool turns', async () => {
    const records: CallRecord[] = [];
    const { calls } = mockFetch(ndjsonResponse([{ message: { thinking: 'opaque', tool_calls: [{ function: { name: 'x', arguments: {} } }] }, done: true }]),
      ndjsonResponse([{ message: { content: 'ok' }, done: true }]), ndjsonResponse([{ message: { content: 'ok' }, done: true }]));
    const h = handler({ telemetry: { record(r) { records.push(r); } } });
    const reply = await h.chat(ollama, chatReq());
    const req = chatReq({ messages: [{ role: 'assistant', content: '', providerState: reply.providerState, toolCalls: reply.toolCalls }] });
    await h.chat(ollama, req);
    await h.chat(ollama, { ...req, model: 'other' });
    expect(calls[1]?.body).toMatchObject({ messages: [{ thinking: 'opaque' }] });
    expect(JSON.stringify([calls[2]?.body, records])).not.toContain('opaque');
  });

  it('carries Gemini call IDs through parallel results and includes thoughts in total output once', async () => {
    const { calls } = mockFetch(jsonResponse({
      candidates: [{ content: { parts: ['one', 'two'].map(id => ({ functionCall: { id, name: 'lookup', args: {} } })) }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, thoughtsTokenCount: 5 },
    }), jsonResponse({ candidates: [{ finishReason: 'STOP' }] }));
    const conn: Connection = { id: 'g', provider: 'google', keyRef: { kind: 'none' } };
    const h = handler();
    const first = await h.chat(conn, chatReq());
    expect(first.usage).toMatchObject({ outputTokens: 8, reasoningTokens: 5 });
    await h.chat(conn, chatReq({ messages: [
      { role: 'assistant', content: '', providerState: first.providerState },
      ...first.toolCalls!.map(call => ({ role: 'tool' as const, name: call.name, toolCallId: call.id, content: '{}' })),
    ] }));
    expect(calls[1]?.body).toMatchObject({ contents: [{ role: 'model' }, { parts: [
      { functionResponse: { id: 'one' } }, { functionResponse: { id: 'two' } },
    ] }] });
  });

  it('preserves image and document tool outputs across Anthropic and Responses', async () => {
    const { calls } = mockFetch(jsonResponse({ content: [], stop_reason: 'end_turn' }), jsonResponse({ status: 'completed', output: [] }));
    const req = chatReq({ messages: [{ role: 'tool', toolCallId: 'x', content: [
      { type: 'image', dataBase64: 'AQ==' }, { type: 'file', dataBase64: 'Ag==' },
    ] }] });
    await handler().chat({ id: 'a', provider: 'anthropic', keyRef: { kind: 'none' } }, req);
    await handler().chat({ ...local, protocol: 'responses' }, req);
    expect(calls[0]?.body).toMatchObject({ messages: [{ content: [{ type: 'tool_result', content: [{ type: 'image' }, { type: 'document' }] }] }] });
    expect(calls[1]?.body).toMatchObject({ input: [{ type: 'function_call_output', output: [{ type: 'input_image' }, { type: 'input_file' }] }] });
  });

  it('ends at the SSE sentinel even if the server leaves its socket open', async () => {
    mockFetch(call => streamingResponse([
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    ], { signal: call.signal, hangUntilAbort: true }));
    await expect(handler().chat({ ...local, timeoutMs: 250 }, chatReq())).resolves.toMatchObject({ text: 'ok' });
  });
});

describe('named profiles through the public handler', () => {
  it.each(Object.entries(PROVIDER_PROFILES))('round-trips %s through the configured transport', async (provider, profile) => {
    const records: CallRecord[] = [];
    const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      if (provider === 'ollama') return ndjsonResponse([{ message: { content: 'answer' }, done: true }]);
      if (provider === 'anthropic') return jsonResponse({ content: [{ type: 'text', text: 'answer' }], stop_reason: 'end_turn' });
      if (provider === 'google') return jsonResponse({ candidates: [{ content: { parts: [{ text: 'answer' }] }, finishReason: 'STOP' }] });
      if (provider === 'open-responses') return jsonResponse({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'answer' }] }] });
      return ok();
    });
    const h = handler({ telemetry: { record(r) { records.push(r); } } });
    const conn: Connection = {
      id: 'matrix', provider, fetch: transport,
      baseUrl: profile.defaultBaseUrl ? undefined : 'https://custom.test/v1',
      keyRef: profile.auth === 'none' ? { kind: 'none' } : { kind: 'literal', value: 'matrix-fixture' },
    };
    const result = await h.chat(conn, chatReq());
    expect(result).toMatchObject({ text: 'answer', source: { provider, connectionId: 'matrix' } });
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0]!;
    expect(String(url).startsWith((profile.defaultBaseUrl ?? conn.baseUrl) + '/')).toBe(true);
    const headers = new Headers(init?.headers);
    if (profile.auth === 'none') expect(headers.has('authorization')).toBe(false);
    else if (profile.auth === 'bearer') expect(headers.get('authorization')).toBe('Bearer matrix-fixture');
    else expect(headers.get(profile.auth === 'api-key-header' ? 'api-key' : profile.auth)).toBe('matrix-fixture');
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records)).not.toContain('matrix-fixture');
  });
});
