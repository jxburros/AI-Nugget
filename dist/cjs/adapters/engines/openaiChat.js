"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenAIChatAdapter = void 0;
exports.shouldRetryWithoutReasoningEffort = shouldRetryWithoutReasoningEffort;
exports.openAiPromptCache = openAiPromptCache;
const errors_js_1 = require("../../errors.js");
const tokens_js_1 = require("../../tokens.js");
const transport_js_1 = require("../../transport.js");
const util_js_1 = require("../../util.js");
const base_js_1 = require("./base.js");
class OpenAIChatAdapter {
    profile;
    provider;
    constructor(provider, profile) {
        this.profile = profile;
        this.provider = provider;
    }
    async chat(conn, req) {
        let final;
        for await (const event of this.stream(conn, req)) {
            if (event.type === 'done')
                final = event.result;
            if (event.type === 'error')
                throw event.error;
        }
        if (!final)
            throw new errors_js_1.AIError('Provider stream ended without a result', { kind: 'invalid_response', provider: conn.provider });
        return final;
    }
    async *stream(conn, req) {
        const started = Date.now();
        let firstTokenMs = null;
        let text = '';
        let toolCalls = [];
        let inputTokens;
        let outputTokens;
        let finish;
        let sawTerminal = false;
        let reasoningText = '';
        // Echo reasoning back under the key it arrived in: DeepSeek/Kimi/Z.AI read
        // `reasoning_content`, Together/Groq-style servers read `reasoning`.
        let reasoningKey = 'reasoning_content';
        const media = [];
        let audioData = '';
        let audioTranscript = '';
        let assistantState;
        yield { type: 'start', callId: '', provider: conn.provider, model: req.model };
        if (req.mcpServers?.length)
            throw (0, base_js_1.mcpUnsupported)(conn.provider, 'Chat Completions');
        if (req.promptCache && !this.profile.quirks?.promptCache)
            yield (0, base_js_1.promptCacheUnsupported)(conn.provider);
        if (req.speed && !this.profile.quirks?.speeds?.[req.speed])
            yield* (0, base_js_1.speedUnsupported)(conn.provider, req);
        yield* (0, base_js_1.unsupportedSettings)(conn.provider, req, 'Chat Completions', ['includeReasoning']);
        let serviceTier;
        const logprobs = [];
        let cachedTokens;
        let reasoningTokens;
        let returnedModel;
        const timeout = (0, base_js_1.streamTimeout)(conn, req.signal);
        try {
            let res;
            try {
                res = await (0, transport_js_1.postResponse)(urlFor(conn, this.profile, req), openAiBody(req, this.profile, conn.provider), conn.headers, timeout.signal, conn.provider, conn.fetch);
            }
            catch (error) {
                // OpenAI's `/chat/completions` refuses function tools on a reasoning model
                // unless `reasoning_effort` is `'none'` ("Function tools with reasoning_effort
                // are not supported … use /v1/responses or set reasoning_effort to 'none'").
                // The nugget never sets `reasoning_effort` itself, so the provider default
                // applies and every tool-using turn 400s. Rather than make each app learn
                // this the hard way, retry the one request once with the effort disabled
                // and say so on the stream. Reactive on purpose: sending
                // `reasoning_effort` up front would 400 on non-reasoning models instead.
                // A caller-requested effort is overridden too — the alternative is a hard
                // 400 with no tool call at all — and the context event says so.
                if (!shouldRetryWithoutReasoningEffort(error, req))
                    throw error;
                yield {
                    type: 'context',
                    kind: 'reasoning_effort_disabled_for_tools',
                    data: {
                        reason: 'provider rejected function tools with reasoning_effort; retried with reasoning_effort: none',
                        requested: req.providerOptions?.reasoning_effort ?? req.reasoningEffort ?? null,
                    },
                };
                const retryReq = { ...req, providerOptions: { ...req.providerOptions, reasoning_effort: 'none' } };
                res = await (0, transport_js_1.postResponse)(urlFor(conn, this.profile, retryReq), openAiBody(retryReq, this.profile, conn.provider), conn.headers, timeout.signal, conn.provider, conn.fetch);
            }
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/event-stream')) {
                // Server ignored stream:true (or is a buffered gateway) — recover the whole body.
                const raw = (0, util_js_1.asRecord)((0, base_js_1.safeParse)(await res.text()));
                (0, base_js_1.checkFrame)(raw, conn.provider);
                if (!raw || (!(0, util_js_1.asRecord)(Array.isArray(raw.choices) ? raw.choices[0] : undefined)?.message && typeof raw.text !== 'string')) {
                    throw new errors_js_1.AIError('Missing chat completion', { kind: 'invalid_response', provider: conn.provider });
                }
                returnedModel = (0, util_js_1.asString)(raw.model);
                serviceTier = servedTier(raw);
                reasoningTokens = (0, util_js_1.asNumber)((0, util_js_1.asRecord)((0, util_js_1.asRecord)(raw.usage)?.completion_tokens_details)?.reasoning_tokens);
                firstTokenMs = Date.now() - started;
                const parsed = parseOpenAiResponse(raw, req);
                const choices = (0, util_js_1.asRecord)(raw)?.choices;
                const choice = (0, util_js_1.asRecord)(Array.isArray(choices) ? choices[0] : undefined);
                assistantState = (0, util_js_1.asRecord)(choice?.message);
                logprobs.push(...(0, base_js_1.parseLogprobs)((0, util_js_1.asRecord)(choice?.logprobs)?.content));
                text = parsed.text;
                toolCalls = parsed.toolCalls;
                for (const item of parsed.media) {
                    media.push(item);
                    yield { type: 'context', kind: 'media', data: item };
                }
                inputTokens = parsed.inputTokens;
                cachedTokens = parsed.cachedTokens;
                outputTokens = parsed.outputTokens;
                finish = parsed.finish;
                sawTerminal = true;
                if (parsed.reasoning)
                    yield { type: 'reasoning', text: parsed.reasoning };
                if (text)
                    yield { type: 'delta', text };
                for (const call of toolCalls)
                    yield { type: 'tool_call', call };
            }
            else {
                const partialTools = new Map();
                for await (const line of (0, transport_js_1.sseLines)(res, timeout.bump)) {
                    const chunk = (0, base_js_1.safeParse)(line);
                    const record = (0, util_js_1.asRecord)(chunk);
                    if (!record)
                        continue;
                    (0, base_js_1.checkFrame)(record, conn.provider);
                    returnedModel = (0, util_js_1.asString)(record.model) ?? returnedModel;
                    serviceTier = servedTier(record) ?? serviceTier;
                    const usage = (0, util_js_1.asRecord)(record.usage);
                    reasoningTokens = (0, util_js_1.asNumber)((0, util_js_1.asRecord)(usage?.completion_tokens_details)?.reasoning_tokens) ?? reasoningTokens;
                    inputTokens = (0, util_js_1.asNumber)(usage?.prompt_tokens) ?? inputTokens;
                    outputTokens = (0, util_js_1.asNumber)(usage?.completion_tokens) ?? outputTokens;
                    cachedTokens = (0, util_js_1.asNumber)((0, util_js_1.asRecord)(usage?.prompt_tokens_details)?.cached_tokens) ?? cachedTokens;
                    const choices = Array.isArray(record.choices) ? record.choices : [];
                    const choice = (0, util_js_1.asRecord)(choices[0]);
                    finish = (0, util_js_1.asString)(choice?.finish_reason) ?? finish;
                    logprobs.push(...(0, base_js_1.parseLogprobs)((0, util_js_1.asRecord)(choice?.logprobs)?.content));
                    if (choice?.finish_reason)
                        sawTerminal = true;
                    const delta = (0, util_js_1.asRecord)(choice?.delta);
                    // Reasoning tokens (DeepSeek `reasoning_content`, others `reasoning`)
                    // ride their own channel so they don't contaminate the answer text.
                    const reasoning = (0, util_js_1.asString)(delta?.reasoning_content) ?? (0, util_js_1.asString)(delta?.reasoning);
                    if (reasoning && (0, util_js_1.asString)(delta?.reasoning_content) === undefined)
                        reasoningKey = 'reasoning';
                    if (reasoning)
                        reasoningText += reasoning;
                    if (reasoning)
                        yield { type: 'reasoning', text: reasoning };
                    // In-band media: OpenRouter-style `delta.images` and chat `delta.audio`.
                    for (const item of imagesFrom(delta?.images)) {
                        media.push(item);
                        yield { type: 'context', kind: 'media', data: item };
                    }
                    const audio = (0, util_js_1.asRecord)(delta?.audio);
                    if (audio) {
                        audioData += (0, util_js_1.asString)(audio.data) ?? '';
                        audioTranscript += (0, util_js_1.asString)(audio.transcript) ?? '';
                    }
                    const piece = (0, util_js_1.asString)(delta?.content);
                    if (piece) {
                        if (firstTokenMs === null)
                            firstTokenMs = Date.now() - started;
                        text += piece;
                        yield { type: 'delta', text: piece };
                    }
                    const calls = Array.isArray(delta?.tool_calls) ? delta.tool_calls : [];
                    for (const [position, callValue] of calls.entries()) {
                        const call = (0, util_js_1.asRecord)(callValue);
                        const index = (0, util_js_1.asNumber)(call?.index) ?? position;
                        const current = partialTools.get(index) ?? { raw: '' };
                        current.id = (0, util_js_1.asString)(call?.id) ?? current.id;
                        const fn = (0, util_js_1.asRecord)(call?.function);
                        current.name = (0, util_js_1.asString)(fn?.name) ?? current.name;
                        current.raw += (0, util_js_1.asString)(fn?.arguments) ?? (fn?.arguments === undefined ? '' : JSON.stringify(fn.arguments));
                        partialTools.set(index, current);
                    }
                }
                toolCalls = [...partialTools.values()].filter((call) => call.name).map((call) => ({
                    id: call.id ?? (0, base_js_1.randomId)(),
                    name: call.name,
                    raw: call.raw,
                    arguments: (0, base_js_1.parseArgs)(call.raw),
                }));
                for (const call of toolCalls)
                    yield { type: 'tool_call', call };
            }
            if (audioData) {
                const item = { type: 'audio', mimeType: audioMime(req), dataBase64: audioData, ...(audioTranscript ? { transcript: audioTranscript } : {}) };
                media.push(item);
                yield { type: 'context', kind: 'media', data: item };
            }
            if (!sawTerminal && !text && !toolCalls.length && !media.length && !reasoningText) {
                throw new errors_js_1.AIError('Empty chat completion stream', { kind: 'invalid_response', provider: conn.provider });
            }
            if (!sawTerminal)
                yield (0, base_js_1.streamAnomaly)('stream ended without a finish_reason');
            const result = makeResult(conn, req, text, toolCalls, finish, started, firstTokenMs, inputTokens, outputTokens);
            if (media.length)
                result.media = media;
            if (returnedModel)
                result.returnedModel = returnedModel;
            if (serviceTier)
                result.serviceTier = serviceTier;
            if (logprobs.length)
                result.logprobs = logprobs;
            if (reasoningTokens !== undefined)
                result.usage.reasoningTokens = reasoningTokens;
            if (cachedTokens !== undefined && !result.usage.estimated)
                result.usage.cachedInputTokens = cachedTokens;
            if (this.profile.quirks?.preserveAssistantState) {
                result.providerState = { provider: conn.provider, model: req.model, protocol: 'chat-completions', content: [assistantState ?? {
                            role: 'assistant', content: text,
                            ...(reasoningText ? { [reasoningKey]: reasoningText } : {}),
                            ...(toolCalls.length ? { tool_calls: toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.raw ?? JSON.stringify(call.arguments) } })) } : {}),
                        }] };
            }
            yield { type: 'done', result };
        }
        catch (error) {
            throw (0, base_js_1.streamError)(error, timeout, conn.provider);
        }
        finally {
            timeout.done();
        }
    }
    listModels(conn, options) {
        return (0, base_js_1.listOpenModels)(conn, this.profile, options);
    }
    health(conn) {
        return (0, base_js_1.health)(conn, this.profile);
    }
    async embed(conn, req) {
        if (this.profile.quirks?.embeddings === false)
            throw new errors_js_1.AIError(`${conn.provider} does not expose OpenAI-compatible embeddings on this endpoint`, { kind: 'invalid_request', retryable: false, provider: conn.provider });
        const inputs = Array.isArray(req.input) ? req.input : [req.input];
        const { data } = await (0, transport_js_1.fetchJson)((0, util_js_1.joinUrl)(conn.baseUrl, '/embeddings'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...conn.headers },
            body: JSON.stringify((0, util_js_1.applyProviderOptions)({ model: req.model, input: inputs }, req.providerOptions)),
            signal: req.signal,
            timeoutMs: conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS,
            provider: conn.provider,
            fetch: conn.fetch,
        });
        const record = (0, util_js_1.asRecord)(data);
        const rows = Array.isArray(record?.data) ? record.data : [];
        // Order by the `index` each row reports, falling back to array order.
        const byIndex = rows
            .map((row, i) => ({ index: (0, util_js_1.asRecord)(row)?.index === undefined ? i : (0, util_js_1.asNumber)((0, util_js_1.asRecord)(row)?.index) ?? -1, embedding: (0, util_js_1.asRecord)(row)?.embedding }))
            .sort((a, b) => a.index - b.index);
        if (byIndex.some((row, index) => row.index !== index))
            throw new errors_js_1.AIError('Invalid embedding indices', { kind: 'invalid_response', provider: conn.provider });
        const usage = (0, util_js_1.asRecord)(record?.usage);
        const inputTokens = (0, util_js_1.asNumber)(usage?.prompt_tokens);
        return {
            embeddings: (0, base_js_1.validateEmbeddings)(byIndex.map(row => row.embedding), inputs.length, conn.provider),
            model: req.model,
            usage: { inputTokens, outputTokens: 0, estimated: inputTokens === undefined },
            source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl },
            raw: data,
        };
    }
}
exports.OpenAIChatAdapter = OpenAIChatAdapter;
function openAiBody(req, profile, provider) {
    const body = {
        model: req.model,
        messages: req.messages.map(message => {
            const state = message.providerState;
            return profile.quirks?.preserveAssistantState && message.role === 'assistant' && state?.provider === provider && state.model === req.model && state.protocol === 'chat-completions'
                ? state.content[0] ?? toOpenAiMessage(message, provider) : toOpenAiMessage(message, provider);
        }),
        temperature: req.temperature,
        top_p: req.topP,
        stop: req.stopSequences,
        response_format: responseFormatFor(req, profile),
        tools: req.tools?.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
        tool_choice: typeof req.toolChoice === 'object' ? { type: 'function', function: { name: req.toolChoice.name } } : req.toolChoice,
        stream: true,
        // Many OpenAI-compatible local servers (llama.cpp, LM Studio, vLLM) choke
        // on or ignore stream_options — only send it where the profile confirms
        // the server understands it.
        stream_options: profile.quirks?.supportsUsageInStream ? { include_usage: true } : undefined,
    };
    if (req.maxTokens !== undefined)
        body[profile.quirks?.maxTokensParam ?? 'max_tokens'] = req.maxTokens;
    // First-class reasoning effort → OpenAI's `reasoning_effort`. Only sent when
    // asked for: non-reasoning models reject the parameter outright.
    if (req.reasoningEffort !== undefined)
        body.reasoning_effort = req.reasoningEffort;
    // The remaining settings use the wire's common names. A provider that lacks
    // one answers with its own typed 400, as with any other unknown field.
    if (req.topK !== undefined)
        body.top_k = req.topK;
    if (req.seed !== undefined)
        body[profile.quirks?.seedParam ?? 'seed'] = req.seed;
    if (req.frequencyPenalty !== undefined)
        body.frequency_penalty = req.frequencyPenalty;
    if (req.presencePenalty !== undefined)
        body.presence_penalty = req.presencePenalty;
    if (req.verbosity !== undefined)
        body.verbosity = req.verbosity;
    if (req.logprobs !== undefined) {
        body.logprobs = req.logprobs !== false;
        if (typeof req.logprobs === 'number')
            body.top_logprobs = req.logprobs;
    }
    // OpenAI rejects `parallel_tool_calls` on a request without tools.
    if (req.parallelToolCalls !== undefined && req.tools?.length)
        body.parallel_tool_calls = req.parallelToolCalls;
    if (req.endUserId !== undefined)
        body[profile.quirks?.endUserParam ?? 'user'] = req.endUserId;
    if (req.speed)
        Object.assign(body, profile.quirks?.speeds?.[req.speed]);
    // providerOptions carries OpenAI-native fields the nugget doesn't model
    // (`reasoning_effort`, `parallel_tool_calls`, `seed`, `logprobs`, …). `apiVersion`
    // is consumed by urlFor for Azure and stripped here so it never hits the body.
    if (req.promptCache && profile.quirks?.promptCache)
        Object.assign(body, openAiPromptCache(req));
    const { apiVersion, ...passthrough } = req.providerOptions ?? {};
    void apiVersion;
    return (0, util_js_1.applyProviderOptions)(body, Object.keys(passthrough).length ? passthrough : undefined);
}
/** The tier a response says it used: top-level `service_tier`, in `usage` (Mistral), or Vercel's gateway metadata. */
function servedTier(record) {
    return (0, util_js_1.asString)(record.service_tier) ?? (0, util_js_1.asString)((0, util_js_1.asRecord)(record.usage)?.service_tier)
        ?? (0, util_js_1.asString)((0, util_js_1.asRecord)((0, util_js_1.asRecord)(record.provider_metadata)?.gateway)?.serviceTier);
}
function responseFormatFor(req, profile) {
    if (req.responseFormat?.type !== 'json')
        return undefined;
    if (req.responseFormat.schema && profile.quirks?.supportsJsonSchema) {
        return { type: 'json_schema', json_schema: { name: 'response', schema: req.responseFormat.schema } };
    }
    return { type: 'json_object' };
}
function toOpenAiMessage(message, provider) {
    return {
        role: message.role,
        content: typeof message.content === 'string'
            ? message.content
            : message.content.map((part) => openAiPart(part, provider)),
        name: message.role === 'tool' ? message.name : undefined,
        tool_call_id: message.toolCallId,
        tool_calls: message.toolCalls?.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.raw ?? JSON.stringify(call.arguments) } })),
    };
}
function urlFor(conn, profile, req) {
    if (profile.quirks?.urlTemplate) {
        // `{apiVersion}` (Azure) is filled from a per-call override, then the
        // profile default — so a retired Azure api-version is fixable without a
        // library release: pass `providerOptions: { apiVersion: '2025-01-01-preview' }`.
        const apiVersion = (0, util_js_1.asString)(req.providerOptions?.apiVersion) ?? profile.quirks.apiVersion ?? '';
        return profile.quirks.urlTemplate
            .replace('{baseUrl}', conn.baseUrl)
            .replace('{model}', encodeURIComponent(req.model))
            .replace('{apiVersion}', encodeURIComponent(apiVersion));
    }
    return (0, util_js_1.joinUrl)(conn.baseUrl, '/chat/completions');
}
/**
 * Chat Completions content parts. `image_url`, `input_audio` and `file` are
 * OpenAI's own shapes; `video_url` is the de-facto extension used by Kimi,
 * Meta Model API and Qwen — a server without it answers with an honest 400.
 */
function openAiPart(part, provider) {
    switch (part.type) {
        case 'image':
            return { type: 'image_url', image_url: { url: (0, base_js_1.partUrl)(part) } };
        case 'audio': {
            if (!(0, base_js_1.partHasBytes)(part))
                throw (0, base_js_1.unsupportedPart)(provider, part, 'by URL (send base64 bytes)');
            return { type: 'input_audio', input_audio: { data: (0, base_js_1.partBase64)(part) ?? '', format: audioFormat((0, base_js_1.partMime)(part)) } };
        }
        case 'video':
            return { type: 'video_url', video_url: { url: (0, base_js_1.partUrl)(part) } };
        case 'file': {
            if (!(0, base_js_1.partHasBytes)(part))
                throw (0, base_js_1.unsupportedPart)(provider, part, 'by URL (send base64 bytes)');
            return { type: 'file', file: { filename: part.filename ?? 'document', file_data: (0, base_js_1.partUrl)(part) } };
        }
        default:
            return { type: 'text', text: part.text ?? '' };
    }
}
/** `input_audio.format` from a MIME type (`audio/mpeg` → `mp3`, `audio/wav` → `wav`). */
function audioFormat(mime) {
    const sub = mime.split('/')[1]?.split(';')[0] ?? 'wav';
    if (sub === 'mpeg' || sub === 'mp3')
        return 'mp3';
    if (sub === 'x-wav' || sub === 'wave')
        return 'wav';
    return sub;
}
/** MIME type of chat audio output, from the request's `providerOptions.audio.format`. */
function audioMime(req) {
    const format = (0, util_js_1.asString)((0, util_js_1.asRecord)(req.providerOptions?.audio)?.format);
    if (format === 'mp3')
        return 'audio/mpeg';
    if (format === 'pcm16')
        return 'audio/pcm';
    return format ? `audio/${format}` : 'audio/wav';
}
/** OpenRouter-style `images: [{ type: 'image_url', image_url: { url } }]` output. */
function imagesFrom(value) {
    if (!Array.isArray(value))
        return [];
    return value.map((item) => (0, util_js_1.asString)((0, util_js_1.asRecord)((0, util_js_1.asRecord)(item)?.image_url)?.url) ?? (0, util_js_1.asString)((0, util_js_1.asRecord)(item)?.url))
        .filter((url) => !!url)
        .map((url) => (0, base_js_1.mediaFromUrl)('image', url, 'image/png'));
}
function parseOpenAiResponse(raw, req) {
    const record = (0, util_js_1.asRecord)(raw);
    const usage = (0, util_js_1.asRecord)(record?.usage);
    const choice = (0, util_js_1.asRecord)(Array.isArray(record?.choices) ? record.choices[0] : undefined);
    const message = (0, util_js_1.asRecord)(choice?.message);
    const text = (0, util_js_1.asString)(message?.content) ?? (0, util_js_1.asString)(record?.text) ?? '';
    const reasoning = (0, util_js_1.asString)(message?.reasoning_content) ?? (0, util_js_1.asString)(message?.reasoning);
    const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
    const media = imagesFrom(message?.images);
    const audio = (0, util_js_1.asRecord)(message?.audio);
    const audioData = (0, util_js_1.asString)(audio?.data);
    if (audioData) {
        const transcript = (0, util_js_1.asString)(audio?.transcript);
        media.push({ type: 'audio', mimeType: audioMime(req), dataBase64: audioData, ...(transcript ? { transcript } : {}) });
    }
    return {
        text,
        reasoning,
        media,
        finish: (0, util_js_1.asString)(choice?.finish_reason),
        toolCalls: calls.map((value) => {
            const call = (0, util_js_1.asRecord)(value);
            const fn = (0, util_js_1.asRecord)(call?.function);
            const rawArgs = (0, util_js_1.asString)(fn?.arguments) ?? JSON.stringify(fn?.arguments ?? {});
            return { id: (0, util_js_1.asString)(call?.id) ?? (0, base_js_1.randomId)(), name: (0, util_js_1.asString)(fn?.name) ?? 'unknown', raw: rawArgs, arguments: (0, base_js_1.parseArgs)(rawArgs) };
        }),
        inputTokens: (0, util_js_1.asNumber)(usage?.prompt_tokens),
        outputTokens: (0, util_js_1.asNumber)(usage?.completion_tokens),
        cachedTokens: (0, util_js_1.asNumber)((0, util_js_1.asRecord)(usage?.prompt_tokens_details)?.cached_tokens),
    };
}
function makeResult(conn, req, text, toolCalls, finish, started, firstTokenMs, inputTokens, outputTokens) {
    const usage = inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens, estimated: false }
        : (0, tokens_js_1.estimatedUsage)((0, util_js_1.textFromMessages)(req.messages), text);
    return {
        text,
        toolCalls: toolCalls.length ? toolCalls : undefined,
        finishReason: mapFinish(finish, toolCalls.length > 0),
        usage,
        timing: { firstTokenMs, totalMs: Date.now() - started },
        model: req.model,
        source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl },
    };
}
function mapFinish(finish, hasToolCalls) {
    if (finish === 'length')
        return 'length';
    if (finish === 'content_filter')
        return 'content_filter';
    if (hasToolCalls || finish === 'tool_calls' || finish === 'function_call')
        return 'tool';
    return 'stop';
}
/**
 * True when a `/chat/completions` 400 is the "function tools with reasoning_effort
 * are not supported" refusal AND the request actually carried tools AND the caller
 * did not already pin `reasoning_effort` (in which case the choice is theirs).
 */
function shouldRetryWithoutReasoningEffort(error, req) {
    if (!(error instanceof errors_js_1.AIError) || error.status !== 400)
        return false;
    if (!req.tools || req.tools.length === 0)
        return false;
    // Already `'none'` (from either knob) — the refusal is about something else.
    const effective = req.providerOptions && 'reasoning_effort' in req.providerOptions
        ? req.providerOptions.reasoning_effort
        : req.reasoningEffort;
    if (effective === 'none')
        return false;
    const text = `${error.raw ?? ''} ${error.message}`.toLowerCase();
    return text.includes('reasoning_effort') && text.includes('tool');
}
/**
 * OpenAI-family prompt-cache fields. `extended` asks for the longer lifetime:
 * `prompt_cache_options.ttl: '12h'` on the Responses API for GPT-5.6+, and
 * `prompt_cache_retention: '24h'` everywhere else.
 */
function openAiPromptCache(req, responsesApi = false) {
    const out = {};
    if (req.promptCache?.key)
        out.prompt_cache_key = req.promptCache.key;
    if (req.promptCache?.retention === 'extended') {
        if (responsesApi && newCacheModel(req.model))
            out.prompt_cache_options = { ttl: '12h' };
        else
            out.prompt_cache_retention = '24h';
    }
    return out;
}
/** GPT-5.6 and later use `prompt_cache_options` instead of `prompt_cache_retention`. */
function newCacheModel(model) {
    const match = /^gpt-(\d+)(?:\.(\d+))?/.exec(model);
    if (!match)
        return false;
    const major = Number(match[1]);
    const minor = Number(match[2] ?? 0);
    return major > 5 || (major === 5 && minor >= 6);
}
