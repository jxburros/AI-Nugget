"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AnthropicAdapter = void 0;
const errors_js_1 = require("../../errors.js");
const tokens_js_1 = require("../../tokens.js");
const transport_js_1 = require("../../transport.js");
const util_js_1 = require("../../util.js");
const base_js_1 = require("./base.js");
const JSON_MODE_TOOL = 'json_output';
class AnthropicAdapter {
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
            throw new errors_js_1.AIError('Anthropic stream ended without a result', { kind: 'invalid_response', provider: conn.provider });
        return result;
    }
    async *stream(conn, req) {
        const started = Date.now();
        const nativeJson = modernModel(req.model);
        const jsonMode = req.responseFormat?.type === 'json' && !nativeJson && !req.tools?.length;
        let firstTokenMs = null;
        let text = '';
        let inputTokens;
        let outputTokens;
        let returnedModel;
        const cache = {};
        let stopReason;
        let sawTerminal = false;
        const emittedTools = [];
        const responseBlocks = new Map();
        // Partial tool_use blocks keyed by content-block index (input_json_delta accumulation).
        const blocks = new Map();
        yield { type: 'start', callId: '', provider: conn.provider, model: req.model };
        // Anthropic JSON mode is implemented as a forced `json_output` tool, which
        // cannot coexist with the caller's own tools — same silent-downgrade shape
        // as Gemini, so it gets the same signal rather than quietly dropping.
        if (req.responseFormat?.type === 'json' && !nativeJson && req.tools?.length) {
            yield {
                type: 'context',
                kind: 'json_mode_downgraded',
                data: { reason: 'Anthropic JSON mode uses a forced tool and cannot be combined with caller tools; the request was sent without JSON mode', provider: conn.provider },
            };
        }
        if (req.responseFormat?.type === 'json' && nativeJson && !req.responseFormat.schema) {
            yield { type: 'context', kind: 'json_mode_downgraded', data: { provider: conn.provider, reason: 'Claude native JSON outputs require a schema; using a JSON instruction without constrained decoding.' } };
        }
        yield* (0, base_js_1.unsupportedSettings)(conn.provider, req, 'The Messages API', ['seed', 'frequencyPenalty', 'presencePenalty', 'verbosity', 'logprobs']);
        if (req.speed !== 'fast')
            yield* (0, base_js_1.speedUnsupported)(conn.provider, req);
        if (nativeJson)
            for (const name of ['temperature', 'topP', 'topK']) {
                if (req[name] !== undefined)
                    yield (0, base_js_1.settingUnsupported)(conn.provider, name, 'This Claude model rejects sampling parameters; the request was sent without it.');
            }
        if (req.includeReasoning !== undefined && !thinkingFor(req)) {
            yield (0, base_js_1.settingUnsupported)(conn.provider, 'includeReasoning', 'Thinking is off for this request; set reasoningEffort to turn it on.');
        }
        let serviceTier;
        const timeout = (0, base_js_1.streamTimeout)(conn, req.signal);
        try {
            // The MCP connector is a beta: the header is added only when servers are sent.
            let headers = req.mcpServers?.length ? withBeta(conn.headers, MCP_BETA) : conn.headers;
            if (req.speed === 'fast' && fastModeBeta(req.model))
                headers = withBeta(headers, FAST_BETA);
            const res = await (0, transport_js_1.postResponse)(`${conn.baseUrl}/v1/messages`, body(req, jsonMode), headers, timeout.signal, conn.provider, conn.fetch);
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/event-stream')) {
                const data = await res.json();
                (0, base_js_1.checkFrame)((0, util_js_1.asRecord)(data), conn.provider);
                if (!Array.isArray((0, util_js_1.asRecord)(data)?.content))
                    throw new errors_js_1.AIError('Missing Anthropic content', { kind: 'invalid_response', provider: conn.provider });
                returnedModel = (0, util_js_1.asString)((0, util_js_1.asRecord)(data)?.model);
                serviceTier = servedTier((0, util_js_1.asRecord)((0, util_js_1.asRecord)(data)?.usage));
                const parsed = parseResponse(data);
                const content = (0, util_js_1.asRecord)(data)?.content;
                if (Array.isArray(content))
                    content.forEach((block, i) => {
                        const record = (0, util_js_1.asRecord)(block);
                        if (record)
                            responseBlocks.set(i, record);
                    });
                inputTokens = readUsage((0, util_js_1.asRecord)((0, util_js_1.asRecord)(data)?.usage), cache) ?? parsed.inputTokens;
                outputTokens = parsed.outputTokens;
                stopReason = parsed.stopReason;
                sawTerminal = true;
                if (jsonMode) {
                    text = jsonTextFrom(parsed.toolCalls, parsed.text);
                    if (text)
                        yield { type: 'delta', text };
                }
                else {
                    text = parsed.text;
                    if (text)
                        yield { type: 'delta', text };
                    for (const call of parsed.toolCalls) {
                        emittedTools.push(call);
                        yield { type: 'tool_call', call };
                    }
                }
            }
            else {
                for await (const line of (0, transport_js_1.sseLines)(res, timeout.bump)) {
                    const record = (0, util_js_1.asRecord)((0, base_js_1.safeParse)(line));
                    if (!record)
                        continue;
                    const type = (0, util_js_1.asString)(record.type);
                    if (type === 'error') {
                        const error = (0, util_js_1.asRecord)(record.error);
                        const statuses = { overloaded_error: 529, rate_limit_error: 429, authentication_error: 401, permission_error: 403, invalid_request_error: 400, not_found_error: 404, api_error: 500, billing_error: 402, timeout_error: 504, request_too_large: 413 };
                        throw (0, errors_js_1.classify)(statuses[(0, util_js_1.asString)(error?.type) ?? ''] ?? 500, JSON.stringify(record), conn.provider);
                    }
                    else if (type === 'message_start') {
                        returnedModel = (0, util_js_1.asString)((0, util_js_1.asRecord)(record.message)?.model);
                        const usage = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(record.message)?.usage);
                        serviceTier = servedTier(usage) ?? serviceTier;
                        inputTokens = readUsage(usage, cache) ?? inputTokens;
                        outputTokens = (0, util_js_1.asNumber)(usage?.output_tokens) ?? outputTokens;
                    }
                    else if (type === 'content_block_start') {
                        const index = (0, util_js_1.asNumber)(record.index) ?? 0;
                        const block = (0, util_js_1.asRecord)(record.content_block);
                        if (block)
                            responseBlocks.set(index, { ...block });
                        if (block?.type === 'tool_use') {
                            blocks.set(index, { id: (0, util_js_1.asString)(block.id) ?? (0, base_js_1.randomId)(), name: (0, util_js_1.asString)(block.name) ?? 'unknown', raw: '' });
                        }
                    }
                    else if (type === 'content_block_delta') {
                        const index = (0, util_js_1.asNumber)(record.index) ?? 0;
                        const delta = (0, util_js_1.asRecord)(record.delta);
                        const block = responseBlocks.get(index);
                        if (block && delta) {
                            const field = delta.type === 'text_delta' ? 'text' : delta.type === 'thinking_delta' ? 'thinking' : delta.type === 'signature_delta' ? 'signature' : undefined;
                            if (field)
                                block[field] = String(block[field] ?? '') + String(delta[field] ?? '');
                            if (delta.type === 'citations_delta')
                                block.citations = [...(Array.isArray(block.citations) ? block.citations : []), delta.citation];
                        }
                        if (delta?.type === 'text_delta') {
                            const piece = (0, util_js_1.asString)(delta.text) ?? '';
                            if (piece) {
                                if (firstTokenMs === null)
                                    firstTokenMs = Date.now() - started;
                                text += piece;
                                yield { type: 'delta', text: piece };
                            }
                        }
                        else if (delta?.type === 'thinking_delta') {
                            // Extended-thinking tokens ride the reasoning channel, kept out of `text`.
                            const piece = (0, util_js_1.asString)(delta.thinking) ?? '';
                            if (piece)
                                yield { type: 'reasoning', text: piece };
                        }
                        else if (delta?.type === 'input_json_delta') {
                            const partial = blocks.get(index);
                            if (partial)
                                partial.raw += (0, util_js_1.asString)(delta.partial_json) ?? '';
                        }
                    }
                    else if (type === 'content_block_stop') {
                        const index = (0, util_js_1.asNumber)(record.index) ?? 0;
                        const finished = responseBlocks.get(index);
                        // Provider-executed MCP calls/results: visible, and kept in providerState for replay.
                        if (finished?.type === 'mcp_tool_use' || finished?.type === 'mcp_tool_result')
                            yield { type: 'context', kind: String(finished.type), data: finished };
                        const partial = blocks.get(index);
                        if (partial) {
                            const call = { id: partial.id, name: partial.name, raw: partial.raw, arguments: (0, base_js_1.parseArgs)(partial.raw) };
                            const block = responseBlocks.get(index);
                            if (block)
                                block.input = call.arguments;
                            blocks.delete(index);
                            if (jsonMode && call.name === JSON_MODE_TOOL) {
                                text = jsonTextFrom([call], text);
                                if (firstTokenMs === null)
                                    firstTokenMs = Date.now() - started;
                                yield { type: 'delta', text };
                            }
                            else {
                                emittedTools.push(call);
                                yield { type: 'tool_call', call };
                            }
                        }
                    }
                    else if (type === 'message_stop') {
                        sawTerminal = true;
                    }
                    else if (type === 'message_delta') {
                        const delta = (0, util_js_1.asRecord)(record.delta);
                        if ((0, util_js_1.asString)(delta?.stop_reason))
                            sawTerminal = true;
                        stopReason = (0, util_js_1.asString)(delta?.stop_reason) ?? stopReason;
                        const usage = (0, util_js_1.asRecord)(record.usage);
                        serviceTier = servedTier(usage) ?? serviceTier;
                        outputTokens = (0, util_js_1.asNumber)(usage?.output_tokens) ?? outputTokens;
                        inputTokens = readUsage(usage, cache) ?? inputTokens;
                    }
                }
            }
            if (blocks.size || (!sawTerminal && !text && !emittedTools.length && !responseBlocks.size)) {
                throw new errors_js_1.AIError('Incomplete Anthropic response', { kind: 'invalid_response', provider: conn.provider });
            }
            if (!sawTerminal)
                yield (0, base_js_1.streamAnomaly)('stream ended without a stop_reason or message_stop');
            const hasTools = emittedTools.length > 0;
            yield { type: 'done', result: {
                    text,
                    ...(returnedModel ? { returnedModel } : {}),
                    ...(serviceTier ? { serviceTier } : {}),
                    providerState: { provider: conn.provider, model: req.model, content: [...responseBlocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block) },
                    toolCalls: hasTools ? emittedTools : undefined,
                    finishReason: mapStop(stopReason, hasTools),
                    usage: inputTokens !== undefined || outputTokens !== undefined
                        ? { inputTokens, outputTokens, ...(cache.read !== undefined ? { cachedInputTokens: cache.read } : {}), ...(cache.write !== undefined ? { cacheWriteTokens: cache.write } : {}), estimated: false }
                        : (0, tokens_js_1.estimatedUsage)((0, util_js_1.textFromMessages)(req.messages), text),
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
    /**
     * Lists models from Anthropic's `/v1/models` endpoint (auth + version headers
     * already applied to `conn.headers`). The endpoint does not report a context
     * window, so `contextWindow` is left undefined rather than guessed.
     */
    async listModels(conn, options = {}) {
        const models = [];
        for await (const rows of (0, base_js_1.modelPages)(conn, '/v1/models', options.signal)) {
            for (const row of rows) {
                const id = (0, util_js_1.asString)(row.id);
                if (!id)
                    continue;
                const window = (0, util_js_1.asNumber)(row.max_input_tokens);
                models.push({ id, ...(window ? { contextWindow: window } : {}), source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl } });
            }
        }
        return models;
    }
}
exports.AnthropicAdapter = AnthropicAdapter;
function body(req, jsonMode) {
    const system = req.messages.filter((m) => m.role === 'system').map((m) => textContent(m.content)).join('\n\n') || undefined;
    const base = {
        model: req.model,
        max_tokens: req.maxTokens ?? 4096,
        temperature: req.temperature,
        top_p: req.topP,
        top_k: req.topK,
        stop_sequences: req.stopSequences,
        system,
        messages: toAnthropicMessages(req.messages.filter((m) => m.role !== 'system'), req.model),
        stream: true,
    };
    if (req.responseFormat?.type === 'json' && modernModel(req.model) && req.responseFormat.schema) {
        base.output_config = { format: { type: 'json_schema', schema: schemaFor(req) } };
    }
    if (req.responseFormat?.type === 'json' && modernModel(req.model) && !req.responseFormat.schema) {
        base.system = [system, 'Return only valid JSON, without markdown fences or a preamble.'].filter(Boolean).join('\n\n');
    }
    if (jsonMode) {
        // Forced-tool JSON mode: Anthropic has no response_format, so we make the
        // model answer through a single required tool whose input is the JSON we want.
        base.tools = [{ name: JSON_MODE_TOOL, description: 'Return the answer as a JSON object.', input_schema: schemaFor(req) }];
        base.tool_choice = { type: 'tool', name: JSON_MODE_TOOL };
    }
    else if (req.tools?.length) {
        base.tools = req.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
        if (typeof req.toolChoice === 'object')
            base.tool_choice = { type: 'tool', name: req.toolChoice.name };
        else if (req.toolChoice === 'auto')
            base.tool_choice = { type: 'auto' };
        else if (req.toolChoice === 'none')
            base.tool_choice = { type: 'none' };
        else if (req.toolChoice === 'required')
            base.tool_choice = { type: 'any' };
        if (req.parallelToolCalls !== undefined && req.toolChoice !== 'none') {
            base.tool_choice = { ...((0, util_js_1.asRecord)(base.tool_choice) ?? { type: 'auto' }), disable_parallel_tool_use: !req.parallelToolCalls };
        }
    }
    if (req.reasoningEffort !== undefined) {
        // First-class reasoning effort → extended thinking. Anthropic requires
        // `budget_tokens < max_tokens` and rejects temperature/top_p alongside
        // thinking, so the budget is fitted under max_tokens (raising max_tokens
        // when the caller's value leaves no room) and the samplers are dropped.
        if (modernModel(req.model)) {
            const none = req.reasoningEffort === 'none';
            if (none && alwaysThinking(req.model))
                throw new errors_js_1.AIError('This Claude model cannot disable thinking; choose a reasoning effort instead.', { kind: 'invalid_request', provider: 'anthropic' });
            base.output_config = { ...(0, util_js_1.asRecord)(base.output_config), effort: none ? 'low' : req.reasoningEffort === 'minimal' ? 'low' : req.reasoningEffort };
        }
        else if (req.reasoningEffort !== 'none') {
            const budget = util_js_1.REASONING_BUDGET_TOKENS[req.reasoningEffort];
            const maxTokens = typeof base.max_tokens === 'number' ? base.max_tokens : 4096;
            if (maxTokens <= budget)
                base.max_tokens = budget + 1024;
            delete base.temperature;
            delete base.top_p;
            delete base.top_k;
        }
    }
    const thinking = thinkingFor(req);
    if (thinking)
        base.thinking = req.includeReasoning === undefined ? thinking : { ...thinking, display: req.includeReasoning ? 'summarized' : 'omitted' };
    else if (req.reasoningEffort === 'none')
        base.thinking = { type: betweenTools(req.model) ? 'between_tools' : 'disabled' };
    // Unset and `standard` are the same thing here, and older models reject the field.
    if (req.speed === 'fast')
        base.speed = 'fast';
    if (req.endUserId !== undefined)
        base.metadata = { user_id: req.endUserId };
    // providerOptions carries Anthropic-native fields (`thinking`, `metadata`,
    // top-level `cache_control` extras, `service_tier`, …) without a release.
    if (req.promptCache) {
        // Automatic caching: one top-level breakpoint the API moves forward as the conversation grows.
        base.cache_control = req.promptCache.retention === 'extended' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
    }
    if (req.mcpServers?.length) {
        base.mcp_servers = req.mcpServers.map((server) => {
            const token = (0, util_js_1.mcpToken)(server);
            return { type: 'url', url: server.url, name: server.name, ...(token ? { authorization_token: token } : {}) };
        });
        base.tools = [...(Array.isArray(base.tools) ? base.tools : []), ...req.mcpServers.map((server) => ({
                type: 'mcp_toolset',
                mcp_server_name: server.name,
                ...(server.allowedTools ? {
                    default_config: { enabled: false },
                    configs: Object.fromEntries(server.allowedTools.map((name) => [name, { enabled: true }])),
                } : {}),
            }))];
    }
    const result = (0, util_js_1.applyProviderOptions)(base, req.providerOptions, ['output_config']);
    if (modernModel(req.model)) {
        delete result.temperature;
        delete result.top_p;
        delete result.top_k;
    }
    const choice = (0, util_js_1.asRecord)(result.tool_choice);
    if (noForcedTools(req.model) && (choice?.type === 'tool' || choice?.type === 'any')) {
        throw new errors_js_1.AIError('This Claude model does not support forced tool choice; use auto or structured outputs.', { kind: 'invalid_request', provider: 'anthropic' });
    }
    return result;
}
function toAnthropicMessages(messages, model) {
    const out = [];
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        if (message.role !== 'tool') {
            out.push(toAnthropicMessage(message, model));
            continue;
        }
        const content = [];
        while (index < messages.length && messages[index]?.role === 'tool') {
            const toolMessage = messages[index];
            content.push({ type: 'tool_result', tool_use_id: toolMessage.toolCallId ?? '', content: typeof toolMessage.content === 'string' ? toolMessage.content : contentBlocks(toolMessage.content) });
            index += 1;
        }
        index -= 1;
        out.push({ role: 'user', content });
    }
    return out;
}
function toAnthropicMessage(m, model) {
    if (m.role === 'assistant' && m.providerState?.provider === 'anthropic' && m.providerState.model === model && m.providerState.protocol === undefined) {
        return { role: 'assistant', content: m.providerState.content };
    }
    // Tool-role messages are handled by toAnthropicMessages' batching loop and
    // never reach here, so no tool branch is needed.
    // assistant turns that carried tool calls replay them as tool_use blocks,
    // preserving any text/image content parts that accompanied the calls.
    if (m.role === 'assistant' && m.toolCalls?.length) {
        const content = [...contentBlocks(m.content)];
        for (const call of m.toolCalls)
            content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.arguments ?? {} });
        return { role: 'assistant', content };
    }
    return {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: typeof m.content === 'string' ? m.content : contentBlocks(m.content),
    };
}
/** Maps text/image/document content — a string or a ContentPart[] — onto Anthropic content blocks. */
function contentBlocks(content) {
    if (typeof content === 'string')
        return content ? [{ type: 'text', text: content }] : [];
    return content.map(anthropicBlock);
}
/**
 * Images and documents (PDF, plain text) by base64 or URL. Claude has no
 * audio or video input, so those fail as a typed `invalid_request`.
 */
function anthropicBlock(part) {
    if (part.type === 'text')
        return { type: 'text', text: part.text ?? '' };
    if (part.type === 'audio' || part.type === 'video')
        throw (0, base_js_1.unsupportedPart)('anthropic', part);
    const blockType = part.type === 'image' ? 'image' : 'document';
    const mime = (0, base_js_1.partMime)(part);
    const source = !(0, base_js_1.partHasBytes)(part)
        ? { type: 'url', url: part.url ?? '' }
        : blockType === 'document' && mime.startsWith('text/')
            ? { type: 'text', media_type: 'text/plain', data: decodeBase64Text((0, base_js_1.partBase64)(part) ?? '') }
            : { type: 'base64', media_type: mime, data: (0, base_js_1.partBase64)(part) ?? '' };
    return { type: blockType, source, ...(blockType === 'document' && part.filename ? { title: part.filename } : {}) };
}
function decodeBase64Text(data) {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}
function textContent(content) {
    if (typeof content === 'string')
        return content;
    if (!content)
        return '';
    return content.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n');
}
function parseResponse(data) {
    const record = (0, util_js_1.asRecord)(data);
    const content = Array.isArray(record?.content) ? record.content : [];
    let text = '';
    const toolCalls = [];
    for (const blockValue of content) {
        const block = (0, util_js_1.asRecord)(blockValue);
        if (block?.type === 'text')
            text += (0, util_js_1.asString)(block.text) ?? '';
        if (block?.type === 'tool_use') {
            toolCalls.push({
                id: (0, util_js_1.asString)(block.id) ?? (0, base_js_1.randomId)(),
                name: (0, util_js_1.asString)(block.name) ?? 'unknown',
                arguments: block.input ?? {},
                raw: JSON.stringify(block.input ?? {}),
            });
        }
    }
    const usage = (0, util_js_1.asRecord)(record?.usage);
    return { text, inputTokens: (0, util_js_1.asNumber)(usage?.input_tokens), outputTokens: (0, util_js_1.asNumber)(usage?.output_tokens), stopReason: (0, util_js_1.asString)(record?.stop_reason), toolCalls };
}
function schemaFor(req) {
    const schema = req.responseFormat?.type === 'json' ? req.responseFormat.schema : undefined;
    return schema ?? { type: 'object' };
}
function jsonTextFrom(toolCalls, fallback) {
    const json = toolCalls.find((call) => call.name === JSON_MODE_TOOL) ?? toolCalls[0];
    if (json)
        return json.raw && json.raw.trim() ? json.raw : JSON.stringify(json.arguments ?? {});
    return fallback;
}
function mapStop(stop, hasTools) {
    if (stop === 'tool_use' && hasTools)
        return 'tool';
    if (stop === 'refusal')
        return 'content_filter';
    if (stop === 'max_tokens')
        return 'length';
    return 'stop';
}
/** Models released after Opus 4.6 use adaptive effort and reject sampling knobs.
 * Covers every Claude 5 and later release, so a new minor version is never sent
 * the retired `budget_tokens` shape. Other unknown/custom IDs keep legacy behavior. */
function modernModel(model) {
    return /^claude-(?:opus-4-[78]|mythos-preview|(?:opus|sonnet|haiku|fable|mythos)-[5-9](?:-\d{1,2})?)(?:-\d{8}|-latest)?$/.test(model);
}
function alwaysThinking(model) {
    return /^claude-(?:fable-|mythos-|opus-5-[5-9](?:-|$)|sonnet-5-[6-9](?:-|$))/.test(model);
}
function noForcedTools(model) {
    return /^claude-(?:(?:opus|sonnet)-5-[5-9]|(?:fable|mythos)-5-[1-9])(?:-|$)/.test(model);
}
/** Sonnet 5.5 has no `disabled` thinking type; this is its closest setting. */
function betweenTools(model) {
    return /^claude-sonnet-5-5(?:-|$)/.test(model);
}
/** The thinking config a request turns on, or undefined when it leaves thinking off or unset. */
function thinkingFor(req) {
    if (req.reasoningEffort === 'none')
        return undefined;
    // Asking modern Claude for readable reasoning implies adaptive thinking.
    if (modernModel(req.model))
        return req.reasoningEffort !== undefined || req.includeReasoning ? { type: 'adaptive' } : undefined;
    return req.reasoningEffort === undefined ? undefined : { type: 'enabled', budget_tokens: util_js_1.REASONING_BUDGET_TOKENS[req.reasoningEffort] };
}
const MCP_BETA = 'mcp-client-2025-11-20';
const FAST_BETA = 'fast-mode-2026-02-01';
/** Fast mode is generally available except on Opus 5, where it is still behind a beta header. */
function fastModeBeta(model) {
    return /^claude-opus-5(?:-\d{8}|-latest)?$/.test(model);
}
/** `usage.speed` names fast mode; `usage.service_tier` covers priority/standard/batch capacity. */
function servedTier(usage) {
    return usage?.speed === 'fast' ? 'fast' : (0, util_js_1.asString)(usage?.service_tier) ?? (0, util_js_1.asString)(usage?.speed);
}
/** Adds a beta flag to `anthropic-beta`, keeping any the caller already set. */
function withBeta(headers, beta) {
    const name = Object.keys(headers).find((key) => key.toLowerCase() === 'anthropic-beta');
    const existing = name ? headers[name].split(',').map((part) => part.trim()).filter(Boolean) : [];
    if (existing.includes(beta))
        return headers;
    const next = { ...headers };
    if (name)
        delete next[name];
    next['anthropic-beta'] = [...existing, beta].join(',');
    return next;
}
/**
 * Total prompt tokens from an Anthropic usage object. Anthropic's
 * `input_tokens` excludes cache reads and writes; the nugget reports the total
 * so `inputTokens` means the same thing across providers, with the cache split
 * recorded separately.
 */
function readUsage(usage, cache) {
    const input = (0, util_js_1.asNumber)(usage?.input_tokens);
    const read = (0, util_js_1.asNumber)(usage?.cache_read_input_tokens);
    const write = (0, util_js_1.asNumber)(usage?.cache_creation_input_tokens);
    if (read !== undefined)
        cache.read = read;
    if (write !== undefined)
        cache.write = write;
    if (input === undefined)
        return undefined;
    return input + (cache.read ?? 0) + (cache.write ?? 0);
}
