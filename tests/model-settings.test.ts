import { afterEach, describe, expect, it, vi } from 'vitest';
import { AIHandler, adapterFor, allowAllPolicy, literalKeySource, profileFor, PROVIDER_PROFILES, type CallRecord, type ChatRequest, type RequestSpeed, type StreamEvent } from '../src/index.js';
import { defineTool, runAgent } from '../src/agent/index.js';
import { chatReq, jsonResponse, mockFetch, ndjsonResponse, resolved, sseResponse } from './helpers.js';

afterEach(() => vi.restoreAllMocks());

const tools = [{ name: 't', description: 'd', parameters: { type: 'object' } }];
const openAiOk = (extra: object = {}) => sseResponse([{ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }], ...extra }]);
const responsesOk = (extra: object = {}, part: object = {}) => jsonResponse({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'x', ...part }] }], ...extra });
const claudeOk = (usage: object = {}) => sseResponse([{ type: 'message_start', message: { usage: { input_tokens: 1, ...usage } } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]);
const geminiOk = (extra: object = {}, candidate: object = {}) => sseResponse([{ candidates: [{ content: { parts: [{ text: 'x' }] }, finishReason: 'STOP', ...candidate }], ...extra }]);
const converseOk = (extra: object = {}) => jsonResponse({ output: { message: { content: [{ text: 'x' }] } }, stopReason: 'end_turn', ...extra });

async function run(provider: string, response: Response, over: Partial<ChatRequest>, protocol?: 'responses' | 'converse') {
  const { calls } = mockFetch(response);
  const events: StreamEvent[] = [];
  for await (const event of adapterFor(provider, 'https://api.test/v1', protocol).stream(resolved(provider), chatReq(over))) events.push(event);
  const done = events.find((event) => event.type === 'done');
  return {
    body: calls[0]!.body as Record<string, unknown>,
    headers: calls[0]!.headers,
    result: done!.type === 'done' ? done!.result : undefined!,
    unsupported: events.flatMap((event) => event.type === 'context' && event.kind === 'setting_unsupported' ? [(event.data as { setting: string }).setting] : []),
  };
}

const EVERYTHING = {
  topK: 5, seed: 7, frequencyPenalty: 0.1, presencePenalty: 0.2, verbosity: 'low', parallelToolCalls: false, logprobs: 2, endUserId: 'u1', includeReasoning: true, tools,
} satisfies Partial<ChatRequest>;

describe('speed maps onto each provider tier', () => {
  it.each<[string, RequestSpeed, Record<string, unknown>]>([
    ['openai', 'fast', { service_tier: 'priority' }],
    ['openai', 'flex', { service_tier: 'flex' }],
    ['openai', 'standard', { service_tier: 'default' }],
    ['openai', 'ultrafast', { service_tier: 'ultrafast' }],
    ['azure-openai-v1', 'fast', { service_tier: 'priority' }],
    ['openrouter', 'ultrafast', { service_tier: 'ultrafast' }],
    ['groq', 'fast', { service_tier: 'performance' }],
    ['groq', 'standard', { service_tier: 'on_demand' }],
    ['mistral', 'fast', { service_tier: 'priority' }],
    ['mistral', 'standard', { service_tier: 'standard_only' }],
    ['cerebras', 'flex', { service_tier: 'flex' }],
    ['fireworks', 'fast', { service_tier: 'priority' }],
    ['deepinfra', 'flex', { service_tier: 'flex' }],
    ['meta', 'fast', { service_tier: 'priority' }],
    ['perplexity', 'flex', { service_tier: 'flex' }],
    ['bedrock', 'fast', { service_tier: 'priority' }],
    ['nebius', 'flex', { service_tier: 'flex' }],
    ['vercel', 'fast', { providerOptions: { gateway: { serviceTier: 'priority' } } }],
  ])('%s %s', async (provider, speed, expected) => {
    const { body, unsupported } = await run(provider, openAiOk(), { speed });
    expect(body).toMatchObject(expected);
    expect(unsupported).toEqual([]);
  });

  it('uses the native field on Responses, Gemini, Claude and Converse', async () => {
    expect((await run('openai', responsesOk(), { speed: 'fast' }, 'responses')).body.service_tier).toBe('priority');
    expect((await run('groq', responsesOk(), { speed: 'standard' }, 'responses')).body.service_tier).toBe('default');
    expect((await run('google', geminiOk(), { speed: 'fast' })).body.serviceTier).toBe('priority');
    expect((await run('google', geminiOk(), { speed: 'standard' })).body.serviceTier).toBe('standard');
    expect((await run('anthropic', claudeOk(), { speed: 'fast' })).body.speed).toBe('fast');
    expect((await run('bedrock', converseOk(), { speed: 'standard', providerOptions: { stream: false } }, 'converse')).body.serviceTier).toEqual({ type: 'default' });
  });

  it('adds the fast-mode beta header only where Claude still needs it', async () => {
    expect((await run('anthropic', claudeOk(), { model: 'claude-opus-5', speed: 'fast' })).headers['anthropic-beta']).toBe('fast-mode-2026-02-01');
    expect((await run('anthropic', claudeOk(), { model: 'claude-opus-5-5', speed: 'fast' })).headers['anthropic-beta']).toBeUndefined();
    expect((await run('anthropic', claudeOk(), { model: 'claude-opus-5' })).headers['anthropic-beta']).toBeUndefined();
  });

  it.each<[string, RequestSpeed, Response]>([
    ['deepseek', 'fast', openAiOk()], ['openai-compat', 'flex', openAiOk()], ['nebius', 'fast', openAiOk()],
    ['anthropic', 'flex', claudeOk()], ['google', 'ultrafast', geminiOk()], ['ollama', 'fast', ndjsonResponse([{ message: { content: 'x' }, done: true }])],
  ])('%s discloses that it has no %s tier instead of pretending', async (provider, speed, response) => {
    const { body, unsupported } = await run(provider, response, { speed });
    expect(unsupported).toEqual(['speed']);
    for (const field of ['service_tier', 'serviceTier', 'speed']) expect(body).not.toHaveProperty(field);
  });

  it('never sends a tier unasked, and lets a native value win', async () => {
    for (const provider of Object.keys(PROVIDER_PROFILES).filter((name) => profileFor(name).quirks?.speeds)) {
      const { body } = await run(provider, openAiOk(), {});
      expect(body, provider).not.toHaveProperty('service_tier');
    }
    expect((await run('openai', openAiOk(), { speed: 'fast', providerOptions: { service_tier: 'scale' } })).body.service_tier).toBe('scale');
  });
});

describe('the tier actually served', () => {
  it('is read from each provider response', async () => {
    expect((await run('openai', openAiOk({ service_tier: 'default' }), { speed: 'fast' })).result.serviceTier).toBe('default');
    expect((await run('openai', jsonResponse({ service_tier: 'priority', choices: [{ message: { content: 'x' } }] }), {})).result.serviceTier).toBe('priority');
    expect((await run('mistral', openAiOk({ usage: { service_tier: 'priority' } }), {})).result.serviceTier).toBe('priority');
    expect((await run('vercel', openAiOk({ provider_metadata: { gateway: { serviceTier: 'flex' } } }), {})).result.serviceTier).toBe('flex');
    expect((await run('openai', responsesOk({ service_tier: 'flex' }), {}, 'responses')).result.serviceTier).toBe('flex');
    expect((await run('google', geminiOk({ usageMetadata: { serviceTier: 'standard' } }), {})).result.serviceTier).toBe('standard');
    expect((await run('anthropic', claudeOk({ speed: 'fast', service_tier: 'standard' }), {})).result.serviceTier).toBe('fast');
    expect((await run('anthropic', claudeOk({ speed: 'standard', service_tier: 'priority' }), {})).result.serviceTier).toBe('priority');
    expect((await run('bedrock', converseOk({ serviceTier: { type: 'priority' } }), { providerOptions: { stream: false } }, 'converse')).result.serviceTier).toBe('priority');
    expect((await run('openai', openAiOk(), {})).result).not.toHaveProperty('serviceTier');
  });

  it('reaches the pricing hook and telemetry', async () => {
    mockFetch(openAiOk({ service_tier: 'priority', usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    const records: CallRecord[] = [];
    const handler = new AIHandler({
      keySource: literalKeySource(), policy: allowAllPolicy(), telemetry: { record(r) { records.push(r); } },
      pricing: ({ serviceTier }) => serviceTier === 'priority' ? 2 : 1,
    });
    await handler.chat({ id: 'c', provider: 'openai', keyRef: { kind: 'literal', value: 'sk-test' } }, chatReq({ speed: 'fast', endUserId: 'user-hash' }));
    expect(records[0]).toMatchObject({ serviceTier: 'priority', costUsd: 2 });
    expect(JSON.stringify(records)).not.toContain('user-hash');
  });
});

describe('every other setting', () => {
  it('Chat Completions', async () => {
    const { body, unsupported } = await run('openai', openAiOk(), EVERYTHING);
    expect(body).toMatchObject({ top_k: 5, seed: 7, frequency_penalty: 0.1, presence_penalty: 0.2, verbosity: 'low', parallel_tool_calls: false, logprobs: true, top_logprobs: 2, safety_identifier: 'u1' });
    expect(unsupported).toEqual(['includeReasoning']);
  });

  it('Chat Completions spells seed and end user per profile, and keeps parallel_tool_calls with tools', async () => {
    const mistral = (await run('mistral', openAiOk(), { seed: 7, endUserId: 'u1', parallelToolCalls: false })).body;
    expect(mistral).toMatchObject({ random_seed: 7, user: 'u1' });
    expect(mistral).not.toHaveProperty('seed');
    expect(mistral).not.toHaveProperty('parallel_tool_calls');
  });

  it('Responses, merging native reasoning/text extras with the portable ones', async () => {
    const { body, unsupported } = await run('openai', responsesOk(), {
      ...EVERYTHING, reasoningEffort: 'high', responseFormat: { type: 'json' }, providerOptions: { reasoning: { mode: 'pro' } },
    }, 'responses');
    expect(body).toMatchObject({
      reasoning: { effort: 'high', summary: 'auto', mode: 'pro' }, text: { verbosity: 'low', format: { type: 'json_object' } },
      top_logprobs: 2, include: ['message.output_text.logprobs'], parallel_tool_calls: false, safety_identifier: 'u1',
    });
    expect(unsupported).toEqual(['topK', 'seed', 'frequencyPenalty', 'presencePenalty']);
    for (const field of ['top_k', 'seed', 'frequency_penalty', 'presence_penalty']) expect(body).not.toHaveProperty(field);
  });

  it('Gemini', async () => {
    const { body, unsupported } = await run('google', geminiOk(), { ...EVERYTHING, model: 'gemini-3.6-flash', reasoningEffort: 'low' });
    expect(body.generationConfig).toMatchObject({ topK: 5, seed: 7, frequencyPenalty: 0.1, presencePenalty: 0.2, responseLogprobs: true, logprobs: 2, thinkingConfig: { thinkingLevel: 'low', includeThoughts: true } });
    expect(unsupported).toEqual(['verbosity', 'parallelToolCalls', 'endUserId']);
  });

  it('modern Claude, including samplers it no longer accepts', async () => {
    const { body, unsupported } = await run('anthropic', claudeOk(), { ...EVERYTHING, model: 'claude-opus-5-6', temperature: 0.2 });
    expect(body).toMatchObject({ thinking: { type: 'adaptive', display: 'summarized' }, tool_choice: { type: 'auto', disable_parallel_tool_use: true }, metadata: { user_id: 'u1' } });
    for (const field of ['top_k', 'temperature']) expect(body).not.toHaveProperty(field);
    expect(unsupported).toEqual(['seed', 'frequencyPenalty', 'presencePenalty', 'verbosity', 'logprobs', 'temperature', 'topK']);
  });

  it('older Claude keeps top_k until extended thinking rules it out', async () => {
    expect((await run('anthropic', claudeOk(), { model: 'claude-haiku-4-5', topK: 5 })).body.top_k).toBe(5);
    const thinking = await run('anthropic', claudeOk(), { model: 'claude-haiku-4-5', topK: 5, reasoningEffort: 'low', includeReasoning: false });
    expect(thinking.body).not.toHaveProperty('top_k');
    expect(thinking.body.thinking).toEqual({ type: 'enabled', budget_tokens: 2048, display: 'omitted' });
    expect((await run('anthropic', claudeOk(), { model: 'claude-haiku-4-5', includeReasoning: true })).unsupported).toEqual(['includeReasoning']);
  });

  it('Ollama', async () => {
    const { body, unsupported, result } = await run('ollama', ndjsonResponse([{ message: { content: 'x' }, logprobs: [{ token: 'x', logprob: -0.5 }], done: true }]), { ...EVERYTHING, toolChoice: 'required' });
    expect(body).toMatchObject({ options: { top_k: 5, seed: 7, frequency_penalty: 0.1, presence_penalty: 0.2 }, logprobs: true, top_logprobs: 2 });
    expect(unsupported).toEqual(['includeReasoning', 'verbosity', 'parallelToolCalls', 'endUserId', 'toolChoice']);
    expect(result.logprobs).toEqual([{ token: 'x', logprob: -0.5 }]);
  });

  it('Converse', async () => {
    const { unsupported } = await run('bedrock', converseOk(), { ...EVERYTHING, providerOptions: { stream: false } }, 'converse');
    expect([...unsupported].sort()).toEqual(Object.keys(EVERYTHING).filter((name) => name !== 'tools').sort());
  });

  it('sends nothing extra when nothing is set', async () => {
    const { body, unsupported } = await run('openai', openAiOk(), {});
    expect(Object.keys(body).sort()).toEqual(['messages', 'model', 'stream', 'stream_options']);
    expect(unsupported).toEqual([]);
  });

  it("maps toolChoice 'required'", async () => {
    const over = { tools, toolChoice: 'required' } as const;
    expect((await run('openai', openAiOk(), over)).body.tool_choice).toBe('required');
    expect((await run('openai', responsesOk(), over, 'responses')).body.tool_choice).toBe('required');
    expect((await run('anthropic', claudeOk(), { ...over, model: 'claude-haiku-5-5' })).body.tool_choice).toEqual({ type: 'any' });
    expect((await run('google', geminiOk(), over)).body.toolConfig).toEqual({ functionCallingConfig: { mode: 'ANY' } });
    expect((await run('bedrock', converseOk(), { ...over, providerOptions: { stream: false } }, 'converse')).body.toolConfig).toMatchObject({ toolChoice: { any: {} } });
    await expect(run('anthropic', claudeOk(), { ...over, model: 'claude-opus-5-6' })).rejects.toMatchObject({ kind: 'invalid_request' });
  });

  it('forwards settings to every agent turn', async () => {
    const { calls } = mockFetch(openAiOk());
    const handler = new AIHandler({ keySource: literalKeySource(), policy: allowAllPolicy() });
    const tool = defineTool({ name: 't', description: 'd', parameters: { type: 'object' }, execute: () => 'ok' });
    await runAgent({ handler, connection: { id: 'c', provider: 'openai', keyRef: { kind: 'literal', value: 'sk-test' } }, model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: [tool], speed: 'fast', seed: 3, verbosity: 'low', parallelToolCalls: false }).result;
    expect(calls[0]!.body).toMatchObject({ service_tier: 'priority', seed: 3, verbosity: 'low', parallel_tool_calls: false });
  });
});

describe('logprobs come back normalized', () => {
  const rows = [{ token: 'x', logprob: -0.1, top_logprobs: [{ token: 'x', logprob: -0.1 }, { token: 'y', logprob: -2 }] }];
  const expected = [{ token: 'x', logprob: -0.1, topLogprobs: [{ token: 'x', logprob: -0.1 }, { token: 'y', logprob: -2 }] }];
  it('from streamed and buffered Chat Completions, Responses and Gemini', async () => {
    const streamed = sseResponse([{ choices: [{ delta: { content: 'x' }, logprobs: { content: rows }, finish_reason: 'stop' }] }]);
    expect((await run('openai', streamed, { logprobs: 2 })).result.logprobs).toEqual(expected);
    const buffered = jsonResponse({ choices: [{ message: { content: 'x' }, logprobs: { content: rows } }] });
    expect((await run('openai', buffered, { logprobs: true })).result.logprobs).toEqual(expected);
    expect((await run('openai', responsesOk({}, { logprobs: rows }), { logprobs: 2 }, 'responses')).result.logprobs).toEqual(expected);
    const logprobsResult = {
      chosenCandidates: [{ token: 'x', logProbability: -0.1 }],
      topCandidates: [{ candidates: [{ token: 'x', logProbability: -0.1 }, { token: 'y', logProbability: -2 }] }],
    };
    expect((await run('google', geminiOk({}, { logprobsResult }), { logprobs: 2 })).result.logprobs).toEqual(expected);
  });
});

describe('effort on current models', () => {
  it.each(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-mythos-5-2', 'claude-sonnet-5-6-20261101'])('%s gets adaptive effort, never budget_tokens', async (model) => {
    const { body } = await run('anthropic', claudeOk(), { model, reasoningEffort: 'xhigh' });
    expect(body).toMatchObject({ thinking: { type: 'adaptive' }, output_config: { effort: 'xhigh' } });
    await expect(run('anthropic', claudeOk(), { model, reasoningEffort: 'none' })).rejects.toMatchObject({ kind: 'invalid_request' });
  });

  it('keeps each older Claude generation on the thinking type it accepts', async () => {
    expect((await run('anthropic', claudeOk(), { model: 'claude-sonnet-5-5', reasoningEffort: 'none' })).body.thinking).toEqual({ type: 'between_tools' });
    expect((await run('anthropic', claudeOk(), { model: 'claude-opus-5', reasoningEffort: 'none' })).body.thinking).toEqual({ type: 'disabled' });
    expect((await run('anthropic', claudeOk(), { model: 'claude-sonnet-4-6', reasoningEffort: 'low' })).body.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
  });

  it.each([
    ['gemini-4-neon', 'max', 'xhigh'], ['gemini-4-neon', 'minimal', 'low'], ['gemini-4-carbon', 'max', 'high'], ['gemini-helium', 'xhigh', 'xhigh'],
    ['gemini-helium', 'minimal', 'minimal'], ['gemini-3.6-flash', 'xhigh', 'high'], ['gemini-3.6-flash', 'none', 'minimal'],
  ] as const)('%s %s → %s', async (model, reasoningEffort, level) => {
    const { body } = await run('google', geminiOk(), { model, reasoningEffort });
    expect((body.generationConfig as Record<string, unknown>).thinkingConfig).toEqual({ thinkingLevel: level });
  });

  it('passes a named effort level to gpt-oss on Ollama', async () => {
    const ok = () => ndjsonResponse([{ message: { content: 'x' }, done: true }]);
    expect((await run('ollama', ok(), { model: 'gpt-oss:120b-cloud', reasoningEffort: 'low' })).body.think).toBe('low');
    expect((await run('ollama', ok(), { model: 'gpt-oss:20b', reasoningEffort: 'max' })).body.think).toBe(true);
  });
});
