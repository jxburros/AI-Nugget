import { AIError } from '../../errors.js';
import { estimatedUsage } from '../../tokens.js';
import { fetchJson, postResponse, sseLines } from '../../transport.js';
import { applyProviderOptions, asNumber, asRecord, asString, joinUrl, textFromMessages } from '../../util.js';
import { DEFAULT_TIMEOUT_MS, checkFrame, validateEmbeddings, health, listOpenModels, mcpUnsupported, mediaFromUrl, promptCacheUnsupported, parseArgs, parseLogprobs, partBase64, partHasBytes, partMime, partUrl, randomId, safeParse, speedUnsupported, streamAnomaly, streamError, streamTimeout, unsupportedPart, unsupportedSettings } from './base.js';
export class OpenAIChatAdapter {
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
            throw new AIError('Provider stream ended without a result', { kind: 'invalid_response', provider: conn.provider });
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
            throw mcpUnsupported(conn.provider, 'Chat Completions');
        if (req.promptCache && !this.profile.quirks?.promptCache)
            yield promptCacheUnsupported(conn.provider);
        if (req.speed && !this.profile.quirks?.speeds?.[req.speed])
            yield* speedUnsupported(conn.provider, req);
        yield* unsupportedSettings(conn.provider, req, 'Chat Completions', ['includeReasoning']);
        let serviceTier;
        const logprobs = [];
        let cachedTokens;
        let reasoningTokens;
        let returnedModel;
        const timeout = streamTimeout(conn, req.signal);
        try {
            let res;
            try {
                res = await postResponse(urlFor(conn, this.profile, req), openAiBody(req, this.profile, conn.provider), conn.headers, timeout.signal, conn.provider, conn.fetch);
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
                res = await postResponse(urlFor(conn, this.profile, retryReq), openAiBody(retryReq, this.profile, conn.provider), conn.headers, timeout.signal, conn.provider, conn.fetch);
            }
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/event-stream')) {
                // Server ignored stream:true (or is a buffered gateway) — recover the whole body.
                const raw = asRecord(safeParse(await res.text()));
                checkFrame(raw, conn.provider);
                if (!raw || (!asRecord(Array.isArray(raw.choices) ? raw.choices[0] : undefined)?.message && typeof raw.text !== 'string')) {
                    throw new AIError('Missing chat completion', { kind: 'invalid_response', provider: conn.provider });
                }
                returnedModel = asString(raw.model);
                serviceTier = servedTier(raw);
                reasoningTokens = asNumber(asRecord(asRecord(raw.usage)?.completion_tokens_details)?.reasoning_tokens);
                firstTokenMs = Date.now() - started;
                const parsed = parseOpenAiResponse(raw, req);
                const choices = asRecord(raw)?.choices;
                const choice = asRecord(Array.isArray(choices) ? choices[0] : undefined);
                assistantState = asRecord(choice?.message);
                logprobs.push(...parseLogprobs(asRecord(choice?.logprobs)?.content));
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
                for await (const line of sseLines(res, timeout.bump)) {
                    const chunk = safeParse(line);
                    const record = asRecord(chunk);
                    if (!record)
                        continue;
                    checkFrame(record, conn.provider);
                    returnedModel = asString(record.model) ?? returnedModel;
                    serviceTier = servedTier(record) ?? serviceTier;
                    const usage = asRecord(record.usage);
                    reasoningTokens = asNumber(asRecord(usage?.completion_tokens_details)?.reasoning_tokens) ?? reasoningTokens;
                    inputTokens = asNumber(usage?.prompt_tokens) ?? inputTokens;
                    outputTokens = asNumber(usage?.completion_tokens) ?? outputTokens;
                    cachedTokens = asNumber(asRecord(usage?.prompt_tokens_details)?.cached_tokens) ?? cachedTokens;
                    const choices = Array.isArray(record.choices) ? record.choices : [];
                    const choice = asRecord(choices[0]);
                    finish = asString(choice?.finish_reason) ?? finish;
                    logprobs.push(...parseLogprobs(asRecord(choice?.logprobs)?.content));
                    if (choice?.finish_reason)
                        sawTerminal = true;
                    const delta = asRecord(choice?.delta);
                    // Reasoning tokens (DeepSeek `reasoning_content`, others `reasoning`)
                    // ride their own channel so they don't contaminate the answer text.
                    const reasoning = asString(delta?.reasoning_content) ?? asString(delta?.reasoning);
                    if (reasoning && asString(delta?.reasoning_content) === undefined)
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
                    const audio = asRecord(delta?.audio);
                    if (audio) {
                        audioData += asString(audio.data) ?? '';
                        audioTranscript += asString(audio.transcript) ?? '';
                    }
                    const piece = asString(delta?.content);
                    if (piece) {
                        if (firstTokenMs === null)
                            firstTokenMs = Date.now() - started;
                        text += piece;
                        yield { type: 'delta', text: piece };
                    }
                    const calls = Array.isArray(delta?.tool_calls) ? delta.tool_calls : [];
                    for (const [position, callValue] of calls.entries()) {
                        const call = asRecord(callValue);
                        const index = asNumber(call?.index) ?? position;
                        const current = partialTools.get(index) ?? { raw: '' };
                        current.id = asString(call?.id) ?? current.id;
                        const fn = asRecord(call?.function);
                        current.name = asString(fn?.name) ?? current.name;
                        current.raw += asString(fn?.arguments) ?? (fn?.arguments === undefined ? '' : JSON.stringify(fn.arguments));
                        partialTools.set(index, current);
                    }
                }
                toolCalls = [...partialTools.values()].filter((call) => call.name).map((call) => ({
                    id: call.id ?? randomId(),
                    name: call.name,
                    raw: call.raw,
                    arguments: parseArgs(call.raw),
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
                throw new AIError('Empty chat completion stream', { kind: 'invalid_response', provider: conn.provider });
            }
            if (!sawTerminal)
                yield streamAnomaly('stream ended without a finish_reason');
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
            throw streamError(error, timeout, conn.provider);
        }
        finally {
            timeout.done();
        }
    }
    listModels(conn, options) {
        return listOpenModels(conn, this.profile, options);
    }
    health(conn) {
        return health(conn, this.profile);
    }
    async embed(conn, req) {
        if (this.profile.quirks?.embeddings === false)
            throw new AIError(`${conn.provider} does not expose OpenAI-compatible embeddings on this endpoint`, { kind: 'invalid_request', retryable: false, provider: conn.provider });
        const inputs = Array.isArray(req.input) ? req.input : [req.input];
        const { data } = await fetchJson(joinUrl(conn.baseUrl, '/embeddings'), {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...conn.headers },
            body: JSON.stringify(applyProviderOptions({ model: req.model, input: inputs }, req.providerOptions)),
            signal: req.signal,
            timeoutMs: conn.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            provider: conn.provider,
            fetch: conn.fetch,
        });
        const record = asRecord(data);
        const rows = Array.isArray(record?.data) ? record.data : [];
        // Order by the `index` each row reports, falling back to array order.
        const byIndex = rows
            .map((row, i) => ({ index: asRecord(row)?.index === undefined ? i : asNumber(asRecord(row)?.index) ?? -1, embedding: asRecord(row)?.embedding }))
            .sort((a, b) => a.index - b.index);
        if (byIndex.some((row, index) => row.index !== index))
            throw new AIError('Invalid embedding indices', { kind: 'invalid_response', provider: conn.provider });
        const usage = asRecord(record?.usage);
        const inputTokens = asNumber(usage?.prompt_tokens);
        return {
            embeddings: validateEmbeddings(byIndex.map(row => row.embedding), inputs.length, conn.provider),
            model: req.model,
            usage: { inputTokens, outputTokens: 0, estimated: inputTokens === undefined },
            source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl },
            raw: data,
        };
    }
}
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
    return applyProviderOptions(body, Object.keys(passthrough).length ? passthrough : undefined);
}
/** The tier a response says it used: top-level `service_tier`, in `usage` (Mistral), or Vercel's gateway metadata. */
function servedTier(record) {
    return asString(record.service_tier) ?? asString(asRecord(record.usage)?.service_tier)
        ?? asString(asRecord(asRecord(record.provider_metadata)?.gateway)?.serviceTier);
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
        const apiVersion = asString(req.providerOptions?.apiVersion) ?? profile.quirks.apiVersion ?? '';
        return profile.quirks.urlTemplate
            .replace('{baseUrl}', conn.baseUrl)
            .replace('{model}', encodeURIComponent(req.model))
            .replace('{apiVersion}', encodeURIComponent(apiVersion));
    }
    return joinUrl(conn.baseUrl, '/chat/completions');
}
/**
 * Chat Completions content parts. `image_url`, `input_audio` and `file` are
 * OpenAI's own shapes; `video_url` is the de-facto extension used by Kimi,
 * Meta Model API and Qwen — a server without it answers with an honest 400.
 */
function openAiPart(part, provider) {
    switch (part.type) {
        case 'image':
            return { type: 'image_url', image_url: { url: partUrl(part) } };
        case 'audio': {
            if (!partHasBytes(part))
                throw unsupportedPart(provider, part, 'by URL (send base64 bytes)');
            return { type: 'input_audio', input_audio: { data: partBase64(part) ?? '', format: audioFormat(partMime(part)) } };
        }
        case 'video':
            return { type: 'video_url', video_url: { url: partUrl(part) } };
        case 'file': {
            if (!partHasBytes(part))
                throw unsupportedPart(provider, part, 'by URL (send base64 bytes)');
            return { type: 'file', file: { filename: part.filename ?? 'document', file_data: partUrl(part) } };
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
    const format = asString(asRecord(req.providerOptions?.audio)?.format);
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
    return value.map((item) => asString(asRecord(asRecord(item)?.image_url)?.url) ?? asString(asRecord(item)?.url))
        .filter((url) => !!url)
        .map((url) => mediaFromUrl('image', url, 'image/png'));
}
function parseOpenAiResponse(raw, req) {
    const record = asRecord(raw);
    const usage = asRecord(record?.usage);
    const choice = asRecord(Array.isArray(record?.choices) ? record.choices[0] : undefined);
    const message = asRecord(choice?.message);
    const text = asString(message?.content) ?? asString(record?.text) ?? '';
    const reasoning = asString(message?.reasoning_content) ?? asString(message?.reasoning);
    const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : [];
    const media = imagesFrom(message?.images);
    const audio = asRecord(message?.audio);
    const audioData = asString(audio?.data);
    if (audioData) {
        const transcript = asString(audio?.transcript);
        media.push({ type: 'audio', mimeType: audioMime(req), dataBase64: audioData, ...(transcript ? { transcript } : {}) });
    }
    return {
        text,
        reasoning,
        media,
        finish: asString(choice?.finish_reason),
        toolCalls: calls.map((value) => {
            const call = asRecord(value);
            const fn = asRecord(call?.function);
            const rawArgs = asString(fn?.arguments) ?? JSON.stringify(fn?.arguments ?? {});
            return { id: asString(call?.id) ?? randomId(), name: asString(fn?.name) ?? 'unknown', raw: rawArgs, arguments: parseArgs(rawArgs) };
        }),
        inputTokens: asNumber(usage?.prompt_tokens),
        outputTokens: asNumber(usage?.completion_tokens),
        cachedTokens: asNumber(asRecord(usage?.prompt_tokens_details)?.cached_tokens),
    };
}
function makeResult(conn, req, text, toolCalls, finish, started, firstTokenMs, inputTokens, outputTokens) {
    const usage = inputTokens !== undefined || outputTokens !== undefined
        ? { inputTokens, outputTokens, estimated: false }
        : estimatedUsage(textFromMessages(req.messages), text);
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
export function shouldRetryWithoutReasoningEffort(error, req) {
    if (!(error instanceof AIError) || error.status !== 400)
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
export function openAiPromptCache(req, responsesApi = false) {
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
//# sourceMappingURL=openaiChat.js.map