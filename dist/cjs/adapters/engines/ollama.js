"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OllamaAdapter = void 0;
const errors_js_1 = require("../../errors.js");
const tokens_js_1 = require("../../tokens.js");
const transport_js_1 = require("../../transport.js");
const util_js_1 = require("../../util.js");
const base_js_1 = require("./base.js");
/** Max concurrent /api/show probes when listing models — enough to be fast, few enough to be polite to a local daemon. */
const SHOW_CONCURRENCY = 6;
class OllamaAdapter {
    provider;
    constructor(provider) {
        this.provider = provider;
    }
    async chat(conn, req) {
        let result;
        for await (const event of this.stream(conn, req)) {
            if (event.type === 'done')
                result = event.result;
            if (event.type === 'error')
                throw event.error;
        }
        if (!result)
            throw new errors_js_1.AIError('Ollama stream ended without a result', { kind: 'invalid_response', provider: conn.provider });
        return result;
    }
    async *stream(conn, req) {
        const started = Date.now();
        let firstTokenMs = null;
        let text = '';
        let thinkingText = '';
        let inputTokens;
        let outputTokens;
        let returnedModel;
        let doneReason;
        let sawTerminal = false;
        const toolCalls = [];
        yield { type: 'start', callId: '', provider: conn.provider, model: req.model };
        if (req.mcpServers?.length)
            throw (0, base_js_1.mcpUnsupported)(conn.provider, 'chat');
        if (req.promptCache)
            yield (0, base_js_1.promptCacheUnsupported)(conn.provider);
        yield* (0, base_js_1.unsupportedSettings)(conn.provider, req, 'The Ollama chat API', ['includeReasoning', 'verbosity', 'parallelToolCalls', 'endUserId']);
        yield* (0, base_js_1.speedUnsupported)(conn.provider, req);
        if (req.tools?.length && req.toolChoice && req.toolChoice !== 'auto')
            yield (0, base_js_1.settingUnsupported)(conn.provider, 'toolChoice', 'Ollama has no tool_choice; the model decides whether to call a tool.');
        const logprobs = [];
        const timeout = (0, base_js_1.streamTimeout)(conn, req.signal);
        try {
            const res = await (0, transport_js_1.postResponse)((0, util_js_1.joinUrl)(conn.baseUrl, '/api/chat'), body(req), conn.headers, timeout.signal, conn.provider, conn.fetch);
            for await (const value of (0, transport_js_1.ndjsonLines)(res, timeout.bump)) {
                const record = (0, util_js_1.asRecord)(value);
                (0, base_js_1.checkFrame)(record, conn.provider);
                returnedModel = (0, util_js_1.asString)(record?.model) ?? returnedModel;
                logprobs.push(...(0, base_js_1.parseLogprobs)(record?.logprobs));
                const message = (0, util_js_1.asRecord)(record?.message);
                const thinking = (0, util_js_1.asString)(message?.thinking);
                if (thinking) {
                    thinkingText += thinking;
                    yield { type: 'reasoning', text: thinking };
                }
                const piece = (0, util_js_1.asString)(message?.content);
                if (piece) {
                    if (firstTokenMs === null)
                        firstTokenMs = Date.now() - started;
                    text += piece;
                    yield { type: 'delta', text: piece };
                }
                inputTokens = (0, util_js_1.asNumber)(record?.prompt_eval_count) ?? inputTokens;
                outputTokens = (0, util_js_1.asNumber)(record?.eval_count) ?? outputTokens;
                doneReason = (0, util_js_1.asString)(record?.done_reason) ?? doneReason;
                if (record?.done === true)
                    sawTerminal = true;
                const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
                for (const callValue of calls) {
                    const fn = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(callValue)?.function);
                    const args = fn?.arguments ?? {};
                    const toolCall = {
                        id: (0, util_js_1.asString)((0, util_js_1.asRecord)(callValue)?.id) ?? (0, base_js_1.randomId)(),
                        name: (0, util_js_1.asString)(fn?.name) ?? 'unknown',
                        // Ollama itself sends a native object, but llama.cpp-style backends
                        // behind the same protocol send a JSON *string* — coerce either into
                        // the object `validateToolArgs` expects.
                        arguments: (0, base_js_1.parseArgs)(args),
                        raw: typeof args === 'string' ? args : JSON.stringify(args),
                    };
                    toolCalls.push(toolCall);
                    yield { type: 'tool_call', call: toolCall };
                }
            }
            if (!sawTerminal && !text && !toolCalls.length)
                throw new errors_js_1.AIError('Empty Ollama chat stream', { kind: 'invalid_response', provider: conn.provider });
            if (!sawTerminal)
                yield (0, base_js_1.streamAnomaly)('NDJSON stream ended without a done record');
            const hasTools = toolCalls.length > 0;
            yield { type: 'done', result: {
                    text,
                    toolCalls: hasTools ? toolCalls : undefined,
                    ...(thinkingText && hasTools ? { providerState: {
                            provider: conn.provider, model: req.model, content: [{ thinking: thinkingText }],
                        } } : {}),
                    ...(returnedModel ? { returnedModel } : {}),
                    ...(logprobs.length ? { logprobs } : {}),
                    finishReason: doneReason === 'length' ? 'length' : hasTools ? 'tool' : 'stop',
                    usage: inputTokens !== undefined || outputTokens !== undefined ? { inputTokens, outputTokens, estimated: false } : (0, tokens_js_1.estimatedUsage)((0, util_js_1.textFromMessages)(req.messages), text),
                    timing: { firstTokenMs, totalMs: Date.now() - started },
                    model: req.model,
                    source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl },
                } };
        }
        catch (error) {
            throw (0, base_js_1.streamError)(error, timeout, conn.provider);
        }
        finally {
            timeout.done();
        }
    }
    async health(conn) {
        await this.listModels({ ...conn, timeoutMs: Math.min(conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS, 10_000) }, { details: false });
        return { ok: true };
    }
    async listModels(conn, options = {}) {
        const { data } = await (0, transport_js_1.fetchJson)(`${conn.baseUrl}/api/tags`, {
            method: 'GET',
            signal: options.signal,
            headers: conn.headers,
            timeoutMs: conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS,
            provider: conn.provider,
            fetch: conn.fetch,
        });
        const models = (0, util_js_1.asRecord)(data)?.models;
        if (!Array.isArray(models))
            throw new errors_js_1.AIError('Invalid Ollama catalog', { kind: 'invalid_response', provider: conn.provider });
        const name = (row) => (0, util_js_1.asString)((0, util_js_1.asRecord)(row)?.name) ?? (0, util_js_1.asString)((0, util_js_1.asRecord)(row)?.model) ?? '';
        let loaded;
        if (options.includeLoaded) {
            try {
                const snapshot = await (0, transport_js_1.fetchJson)((0, util_js_1.joinUrl)(conn.baseUrl, '/api/ps'), {
                    headers: conn.headers, signal: options.signal, provider: conn.provider, fetch: conn.fetch,
                    timeoutMs: Math.min(conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS, 10_000),
                });
                const running = (0, util_js_1.asRecord)(snapshot.data)?.models;
                if (Array.isArray(running) && running.every(name))
                    loaded = new Set(running.map(name));
            }
            catch (error) {
                if (options.signal?.aborted)
                    throw error;
            }
        }
        // Probe /api/show per model for context window + capabilities (best effort),
        // with bounded concurrency so a large model list resolves quickly without
        // opening an unbounded number of sockets against a local daemon.
        return (0, util_js_1.mapWithConcurrency)(models.filter(name), SHOW_CONCURRENCY, async (row) => {
            const id = name(row);
            const info = { id, source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl } };
            const digest = (0, util_js_1.asString)((0, util_js_1.asRecord)(row)?.digest);
            if (digest)
                info.revision = digest;
            if (loaded)
                info.loaded = loaded.has(id);
            if (options.details === false)
                return info;
            const probed = await this.showModel(conn, id, options.signal).catch(error => {
                if (options.signal?.aborted)
                    throw error;
                return undefined;
            });
            if (probed?.contextWindow !== undefined)
                info.contextWindow = probed.contextWindow;
            if (probed?.capabilities)
                info.capabilities = probed.capabilities;
            return info;
        });
    }
    async embed(conn, req) {
        const inputs = Array.isArray(req.input) ? req.input : [req.input];
        const { data } = await (0, transport_js_1.fetchJson)((0, util_js_1.joinUrl)(conn.baseUrl, '/api/embed'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...conn.headers },
            signal: req.signal,
            body: JSON.stringify((0, util_js_1.applyProviderOptions)({ model: req.model, input: inputs }, req.providerOptions)),
            timeoutMs: conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS,
            provider: conn.provider,
            fetch: conn.fetch,
        });
        const record = (0, util_js_1.asRecord)(data);
        const rows = Array.isArray(record?.embeddings) ? record.embeddings : [];
        const embeddings = (0, base_js_1.validateEmbeddings)(rows, inputs.length, conn.provider);
        const inputTokens = (0, util_js_1.asNumber)(record?.prompt_eval_count);
        return {
            embeddings,
            model: req.model,
            usage: { inputTokens, outputTokens: 0, estimated: inputTokens === undefined },
            source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl },
            raw: data,
        };
    }
    async showModel(conn, model, signal) {
        const { data } = await (0, transport_js_1.fetchJson)(`${conn.baseUrl}/api/show`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...conn.headers },
            signal,
            body: JSON.stringify({ model }),
            timeoutMs: Math.min(conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS, 15_000),
            provider: conn.provider,
            fetch: conn.fetch,
        });
        const record = (0, util_js_1.asRecord)(data);
        const modelInfo = (0, util_js_1.asRecord)(record?.model_info);
        let contextWindow;
        if (modelInfo) {
            for (const [key, value] of Object.entries(modelInfo)) {
                if (key.endsWith('.context_length') && typeof value === 'number') {
                    contextWindow = value;
                    break;
                }
            }
        }
        const caps = record?.capabilities;
        const capabilities = Array.isArray(caps) && caps.every((c) => typeof c === 'string') ? caps : undefined;
        const result = {};
        if (contextWindow !== undefined)
            result.contextWindow = contextWindow;
        if (capabilities)
            result.capabilities = capabilities;
        return result;
    }
}
exports.OllamaAdapter = OllamaAdapter;
function body(req) {
    const base = {
        model: req.model,
        messages: req.messages.map(message => toOllamaMessage(message, req.model)),
        stream: true,
        options: { temperature: req.temperature, num_predict: req.maxTokens, top_p: req.topP, top_k: req.topK, seed: req.seed, frequency_penalty: req.frequencyPenalty, presence_penalty: req.presencePenalty, stop: req.stopSequences },
        logprobs: req.logprobs === undefined ? undefined : req.logprobs !== false,
        top_logprobs: typeof req.logprobs === 'number' ? req.logprobs : undefined,
        format: req.responseFormat?.type === 'json' ? (req.responseFormat.schema ?? 'json') : undefined,
        tools: req.tools?.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
    };
    // First-class reasoning effort → Ollama's `think` flag (reasoning arrives in
    // `message.thinking`, which this engine already routes to `reasoning` events).
    // Ollama has no graded effort for most models, so anything but `'none'` is
    // `true`; gpt-oss is the documented exception and takes its level by name.
    // Only sent when asked for: a model without thinking support rejects it.
    if (req.reasoningEffort !== undefined) {
        base.think = /^(?:[^/]+\/)?gpt-oss/.test(req.model) && ['low', 'medium', 'high'].includes(req.reasoningEffort)
            ? req.reasoningEffort : req.reasoningEffort !== 'none';
    }
    // providerOptions reaches Ollama's real request fields — `options.num_ctx`,
    // `options.num_keep`, top-level `keep_alive`, `think`, etc. `options` is
    // merged one level deep so num_ctx joins the samplers above rather than
    // replacing them.
    return (0, util_js_1.applyProviderOptions)(base, req.providerOptions, ['options']);
}
function toOllamaMessage(m, model) {
    // Ollama's chat API carries only text and base64 images; anything else fails
    // honestly instead of being dropped from the prompt.
    const other = typeof m.content === 'string' ? undefined : m.content.find((part) => part.type !== 'text' && part.type !== 'image');
    if (other)
        throw (0, base_js_1.unsupportedPart)('ollama', other);
    const imageParts = typeof m.content === 'string' ? [] : m.content.filter((part) => part.type === 'image');
    const remote = imageParts.find((part) => !(0, base_js_1.partHasBytes)(part));
    if (remote)
        throw (0, base_js_1.unsupportedPart)('ollama', remote, 'by URL (send base64 bytes)');
    const images = imageParts.map((part) => (0, base_js_1.partBase64)(part)).filter(Boolean);
    const message = {
        role: m.role,
        content: typeof m.content === 'string' ? m.content : m.content.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n'),
    };
    if (images && images.length)
        message.images = images;
    if (m.role === 'tool' && m.name)
        message.tool_name = m.name;
    if (m.role === 'assistant' && m.toolCalls?.length) {
        const state = m.providerState;
        if (state?.provider === 'ollama' && state.model === model && state.protocol === undefined) {
            message.thinking = (0, util_js_1.asString)(state.content[0]?.thinking);
        }
        message.tool_calls = m.toolCalls.map((call) => ({ function: { name: call.name, arguments: call.arguments ?? {} } }));
    }
    return message;
}
