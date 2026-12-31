"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GoogleAdapter = void 0;
const errors_js_1 = require("../../errors.js");
const tokens_js_1 = require("../../tokens.js");
const transport_js_1 = require("../../transport.js");
const util_js_1 = require("../../util.js");
const base_js_1 = require("./base.js");
class GoogleAdapter {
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
            throw new errors_js_1.AIError('Google stream ended without a result', { kind: 'invalid_response', provider: conn.provider });
        return result;
    }
    async *stream(conn, req) {
        const started = Date.now();
        let firstTokenMs = null;
        let text = '';
        let inputTokens;
        let outputTokens;
        let returnedModel;
        let reasoningTokens;
        let cachedTokens;
        let finish;
        const toolCalls = [];
        const media = [];
        // The model turn exactly as streamed (text merged, signatures kept), for
        // replay: Gemini 3 rejects a function-call history without its thoughtSignature.
        const modelParts = [];
        yield { type: 'start', callId: '', provider: conn.provider, model: req.model };
        if (req.mcpServers?.length)
            throw (0, base_js_1.mcpUnsupported)(conn.provider, 'generateContent');
        if (req.promptCache)
            yield (0, base_js_1.promptCacheUnsupported)(conn.provider);
        yield* (0, base_js_1.unsupportedSettings)(conn.provider, req, 'generateContent', ['verbosity', 'parallelToolCalls', 'endUserId']);
        if (req.speed === 'ultrafast')
            yield* (0, base_js_1.speedUnsupported)(conn.provider, req);
        let serviceTier;
        const logprobs = [];
        // Gemini rejects `responseMimeType: application/json` combined with function
        // declarations, so `body()` drops JSON mode when tools are present. Surface
        // that downgrade instead of silently returning unstructured text.
        if (jsonModeDowngraded(req)) {
            yield {
                type: 'context',
                kind: 'json_mode_downgraded',
                data: { reason: 'Gemini does not accept JSON response mode together with tools; the request was sent without JSON mode', provider: conn.provider },
            };
        }
        const timeout = (0, base_js_1.streamTimeout)(conn, req.signal);
        try {
            const streamUrl = `${conn.baseUrl}/v1beta/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`;
            const res = await (0, transport_js_1.postResponse)(streamUrl, body(req, conn.provider), conn.headers, timeout.signal, conn.provider, conn.fetch);
            const contentType = res.headers.get('content-type') ?? '';
            const chunks = contentType.includes('text/event-stream') ? (0, transport_js_1.sseLines)(res, timeout.bump) : singleJsonLine(res);
            for await (const line of chunks) {
                const parsed = (0, base_js_1.safeParse)(line);
                const record = (0, util_js_1.asRecord)(parsed);
                (0, base_js_1.checkFrame)(record, conn.provider);
                returnedModel = (0, util_js_1.asString)(record?.modelVersion) ?? returnedModel;
                const promptFeedback = (0, util_js_1.asRecord)(record?.promptFeedback);
                if (!firstCandidate(record) && promptFeedback?.blockReason)
                    finish = 'SAFETY';
                for (const part of candidateParts(record)) {
                    keepPart(modelParts, (0, util_js_1.asRecord)(part));
                    const inline = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(part)?.inlineData);
                    const inlineData = (0, util_js_1.asString)(inline?.data);
                    if (inlineData && (0, util_js_1.asRecord)(part)?.thought !== true) {
                        const mimeType = (0, util_js_1.asString)(inline?.mimeType) ?? 'application/octet-stream';
                        const item = { type: mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('audio/') ? 'audio' : 'file', mimeType, dataBase64: inlineData };
                        media.push(item);
                        yield { type: 'context', kind: 'media', data: item };
                    }
                    const partText = (0, util_js_1.asString)((0, util_js_1.asRecord)(part)?.text);
                    if (partText) {
                        // Gemini marks reasoning parts with `thought: true`; route those to
                        // the reasoning channel so they don't blend into the answer text.
                        if ((0, util_js_1.asRecord)(part)?.thought === true) {
                            yield { type: 'reasoning', text: partText };
                            continue;
                        }
                        if (firstTokenMs === null)
                            firstTokenMs = Date.now() - started;
                        text += partText;
                        yield { type: 'delta', text: partText };
                    }
                    const fnCall = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(part)?.functionCall);
                    if (fnCall) {
                        const call = {
                            id: (0, util_js_1.asString)(fnCall.id) ?? (0, base_js_1.randomId)(),
                            name: (0, util_js_1.asString)(fnCall.name) ?? 'unknown',
                            arguments: fnCall.args ?? {},
                            raw: JSON.stringify(fnCall.args ?? {}),
                        };
                        toolCalls.push(call);
                        yield { type: 'tool_call', call };
                    }
                }
                finish = (0, util_js_1.asString)((0, util_js_1.asRecord)(firstCandidate(record))?.finishReason) ?? finish;
                logprobs.push(...candidateLogprobs(record));
                const usage = (0, util_js_1.asRecord)(record?.usageMetadata);
                serviceTier = (0, util_js_1.asString)(usage?.serviceTier) ?? (0, util_js_1.asString)(usage?.trafficType) ?? serviceTier;
                inputTokens = (0, util_js_1.asNumber)(usage?.promptTokenCount) ?? inputTokens;
                outputTokens = (0, util_js_1.asNumber)(usage?.candidatesTokenCount) ?? outputTokens;
                reasoningTokens = (0, util_js_1.asNumber)(usage?.thoughtsTokenCount) ?? reasoningTokens;
                cachedTokens = (0, util_js_1.asNumber)(usage?.cachedContentTokenCount) ?? cachedTokens;
            }
            if (!finish && !modelParts.length)
                throw new errors_js_1.AIError('Missing Gemini candidate', { kind: 'invalid_response', provider: conn.provider });
            if (!finish)
                yield (0, base_js_1.streamAnomaly)('stream ended without a finishReason');
            const hasTools = toolCalls.length > 0;
            yield { type: 'done', result: {
                    text,
                    ...(returnedModel ? { returnedModel } : {}),
                    ...(serviceTier ? { serviceTier } : {}),
                    ...(logprobs.length ? { logprobs } : {}),
                    ...(media.length ? { media } : {}),
                    providerState: { provider: conn.provider, model: req.model, content: [{ role: 'model', parts: modelParts }] },
                    toolCalls: hasTools ? toolCalls : undefined,
                    finishReason: mapFinish(finish, hasTools),
                    usage: {
                        ...(inputTokens !== undefined || outputTokens !== undefined
                            ? { inputTokens, outputTokens: outputTokens === undefined ? undefined : outputTokens + (reasoningTokens ?? 0), estimated: false }
                            : (0, tokens_js_1.estimatedUsage)((0, util_js_1.textFromMessages)(req.messages), text)),
                        ...(cachedTokens !== undefined ? { cachedInputTokens: cachedTokens } : {}),
                        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
                    },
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
    /** Probe just the first page. */
    async health(conn) {
        try {
            const { data } = await (0, transport_js_1.fetchJson)((0, util_js_1.joinUrl)(conn.baseUrl, '/v1beta/models'), {
                method: 'GET',
                headers: conn.headers,
                timeoutMs: Math.min(conn.timeoutMs ?? base_js_1.DEFAULT_TIMEOUT_MS, 10_000),
                provider: conn.provider,
                fetch: conn.fetch,
            });
            if (!Array.isArray((0, util_js_1.asRecord)(data)?.models))
                return { ok: false, detail: 'Invalid model catalog' };
            return { ok: true };
        }
        catch (error) {
            return { ok: false, detail: error instanceof Error ? error.message : 'Health check failed' };
        }
    }
    /**
     * Lists models from Google's `/v1beta/models`. Strips the `models/` name
     * prefix, and maps `inputTokenLimit` → `contextWindow` and
     * `supportedGenerationMethods` → `capabilities`.
     */
    async listModels(conn, options = {}) {
        const models = [];
        for await (const rows of (0, base_js_1.modelPages)(conn, '/v1beta/models', options.signal)) {
            for (const row of rows) {
                const name = (0, util_js_1.asString)(row.name);
                if (!name)
                    continue;
                const id = name.replace(/^models\//, '');
                const model = { id, source: { provider: conn.provider, connectionId: conn.id, baseUrl: conn.baseUrl } };
                const contextWindow = (0, util_js_1.asNumber)(row.inputTokenLimit);
                if (contextWindow !== undefined)
                    model.contextWindow = contextWindow;
                const methods = row.supportedGenerationMethods;
                if (Array.isArray(methods) && methods.every(m => typeof m === 'string'))
                    model.capabilities = methods;
                if (typeof row.version === 'string')
                    model.revision = row.version;
                models.push(model);
            }
        }
        return models;
    }
}
exports.GoogleAdapter = GoogleAdapter;
/** True when the caller asked for JSON mode but tools force it off. */
function jsonModeDowngraded(req) {
    return req.responseFormat?.type === 'json' && !!req.tools?.length;
}
function body(req, provider) {
    const systemText = req.messages.filter((m) => m.role === 'system').map((m) => textContent(m.content)).join('\n\n');
    const jsonMode = req.responseFormat?.type === 'json' && !req.tools?.length;
    const responseSchema = req.responseFormat?.type === 'json' ? req.responseFormat.schema : undefined;
    const payload = {
        contents: toGoogleContents(req.messages.filter((m) => m.role !== 'system'), req.model, provider),
        generationConfig: {
            temperature: req.temperature,
            topP: req.topP,
            topK: req.topK,
            seed: req.seed,
            frequencyPenalty: req.frequencyPenalty,
            presencePenalty: req.presencePenalty,
            responseLogprobs: req.logprobs === undefined ? undefined : req.logprobs !== false,
            logprobs: typeof req.logprobs === 'number' ? req.logprobs : undefined,
            maxOutputTokens: req.maxTokens,
            stopSequences: req.stopSequences,
            responseMimeType: jsonMode ? 'application/json' : undefined,
            responseSchema: jsonMode ? responseSchema : undefined,
        },
    };
    if (systemText)
        payload.systemInstruction = { parts: [{ text: systemText }] };
    if (req.tools?.length) {
        payload.tools = [{ functionDeclarations: req.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }];
        const mode = req.toolChoice === 'none' ? 'NONE' : typeof req.toolChoice === 'object' || req.toolChoice === 'required' ? 'ANY' : 'AUTO';
        const config = { mode };
        if (typeof req.toolChoice === 'object')
            config.allowedFunctionNames = [req.toolChoice.name];
        payload.toolConfig = { functionCallingConfig: config };
    }
    if (req.speed && req.speed !== 'ultrafast')
        payload.serviceTier = req.speed === 'fast' ? 'priority' : req.speed;
    if (req.reasoningEffort !== undefined || req.includeReasoning !== undefined) {
        // First-class reasoning effort. Gemini 3+ takes a discrete `thinkingLevel`
        // (sending it to 2.x, or sending both knobs, is a 400); 2.x takes a token
        // `thinkingBudget` where 0 disables thinking on models that allow it.
        payload.generationConfig.thinkingConfig = {
            ...(req.reasoningEffort === undefined ? {} : thinkingLevelModel(req.model)
                ? { thinkingLevel: thinkingLevel(req.model, req.reasoningEffort) }
                : { thinkingBudget: util_js_1.REASONING_BUDGET_TOKENS[req.reasoningEffort] }),
            ...(req.includeReasoning === undefined ? {} : { includeThoughts: req.includeReasoning }),
        };
    }
    // providerOptions reaches Google-native fields: top-level `safetySettings`,
    // `cachedContent`, and `generationConfig` extras (`thinkingConfig`,
    // `responseModalities`, …) merged one level deep into generationConfig.
    return (0, util_js_1.applyProviderOptions)(payload, req.providerOptions, ['generationConfig']);
}
function toGoogleContents(messages, model, provider) {
    const contents = [];
    const providerIds = new Set();
    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        const state = message.providerState;
        if (message.role === 'assistant' && state?.provider === provider && state.model === model && state.protocol === undefined && state.content[0]) {
            const parts = state.content[0].parts;
            if (Array.isArray(parts))
                for (const part of parts) {
                    const id = (0, util_js_1.asString)((0, util_js_1.asRecord)((0, util_js_1.asRecord)(part)?.functionCall)?.id);
                    if (id)
                        providerIds.add(id);
                }
            contents.push(state.content[0]);
            continue;
        }
        if (message.role !== 'tool') {
            contents.push(toGoogleContent(message, model));
            continue;
        }
        const parts = [];
        while (index < messages.length && messages[index]?.role === 'tool') {
            const toolMessage = messages[index];
            const id = toolMessage.toolCallId;
            parts.push({ functionResponse: { ...(id && providerIds.has(id) ? { id } : {}), name: toolMessage.name ?? 'unknown', response: toolResponseObject(toolMessage) } });
            index += 1;
        }
        index -= 1;
        contents.push({ role: 'user', parts });
    }
    return contents;
}
function toGoogleContent(m, model) {
    // Tool-role messages are handled by toGoogleContents' batching loop and never
    // reach here, so no tool branch is needed.
    if (m.role === 'assistant' && m.toolCalls?.length) {
        const parts = [...googleParts(m.content)];
        m.toolCalls.forEach((call, i) => {
            const part = { functionCall: { name: call.name, args: call.arguments ?? {} } };
            // History without the original signature (rebuilt by the app, or from
            // another provider): Gemini 3 requires one on the first call of a step,
            // and Google documents this sentinel for exactly that case.
            if (i === 0 && thinkingLevelModel(model))
                part.thoughtSignature = SKIP_SIGNATURE;
            parts.push(part);
        });
        return { role: 'model', parts };
    }
    return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: googleParts(m.content),
    };
}
/** Maps text/media content — a string or a ContentPart[] — onto Google parts. */
function googleParts(content) {
    if (typeof content === 'string')
        return content ? [{ text: content }] : [];
    return content.map((part) => part.type === 'text' ? { text: part.text ?? '' } : mediaPart(part));
}
/**
 * Gemini accepts images, audio, video and documents as `inlineData` bytes, or
 * by URI (`fileData`) for Files API / Cloud Storage / public URLs.
 */
function mediaPart(part) {
    if ((0, base_js_1.partHasBytes)(part))
        return { inlineData: { mimeType: (0, base_js_1.partMime)(part), data: (0, base_js_1.partBase64)(part) ?? '' } };
    return { fileData: { mimeType: (0, base_js_1.partMime)(part), fileUri: part.url ?? '' } };
}
/** Collects a streamed model part for replay, merging adjacent text of the same kind. */
function keepPart(parts, part) {
    if (!part)
        return;
    const last = parts.at(-1);
    const isText = typeof part.text === 'string' && Object.keys(part).every((key) => key === 'text' || key === 'thought' || key === 'thoughtSignature');
    const lastIsText = last && typeof last.text === 'string' && !last.thoughtSignature && Object.keys(last).every((key) => key === 'text' || key === 'thought');
    if (isText && lastIsText && (last.thought === true) === (part.thought === true)) {
        last.text = `${String(last.text)}${String(part.text)}`;
        if (part.thoughtSignature)
            last.thoughtSignature = part.thoughtSignature;
        return;
    }
    parts.push({ ...part });
}
const SKIP_SIGNATURE = 'skip_thought_signature_validator';
/** Gemini 3 and later use `thinkingLevel`; 2.x models use `thinkingBudget`. */
function thinkingLevelModel(model) {
    return geminiMajor(model) >= 3;
}
/** Major version from the model ID; the unnumbered `gemini-helium` takes the same levels as Gemini 4. */
function geminiMajor(model) {
    const name = model.replace(/^models\//, '');
    return name.startsWith('gemini-helium') ? 4 : Number(/^gemini-(\d+)/.exec(name)?.[1] ?? 0);
}
/** Gemini 4 adds `xhigh` (except Carbon, which stops at `high`) and drops `minimal` (except Helium). */
function thinkingLevel(model, effort) {
    if (geminiMajor(model) >= 4) {
        if ((effort === 'xhigh' || effort === 'max') && !/gemini-4-carbon/.test(model))
            return 'xhigh';
        if ((effort === 'none' || effort === 'minimal') && !/gemini-helium/.test(model))
            return 'low';
    }
    return THINKING_LEVEL[effort];
}
/**
 * Effort → Gemini 3 `thinkingLevel`. Gemini 3 cannot fully disable thinking, so
 * `none` maps to its lowest level. Level support varies by model (3 Pro has only
 * `low`/`high`); an unsupported level is the provider's honest 400.
 */
const THINKING_LEVEL = {
    none: 'minimal', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high',
};
function textContent(content) {
    if (typeof content === 'string')
        return content;
    if (!content)
        return '';
    return content.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n');
}
function toolResponseObject(message) {
    if (typeof message.content !== 'string')
        return { content: textContent(message.content) };
    try {
        const parsed = JSON.parse(message.content);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
            return parsed;
    }
    catch {
        // keep string fallback
    }
    return { content: message.content };
}
async function* singleJsonLine(res) {
    const data = await res.json();
    // Non-SSE responses may be a single object or an array of streamed chunks.
    if (Array.isArray(data)) {
        for (const item of data)
            yield JSON.stringify(item);
    }
    else {
        yield JSON.stringify(data);
    }
}
function firstCandidate(record) {
    const candidates = Array.isArray(record?.candidates) ? record.candidates : [];
    return candidates[0];
}
function candidateParts(record) {
    const content = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(firstCandidate(record))?.content);
    return Array.isArray(content?.parts) ? content.parts : [];
}
/** `logprobsResult`: chosen tokens, with the per-position alternatives when `logprobs` asked for them. */
function candidateLogprobs(record) {
    const result = (0, util_js_1.asRecord)((0, util_js_1.asRecord)(firstCandidate(record))?.logprobsResult);
    const rows = (value) => !Array.isArray(value) ? [] : value.flatMap((entry) => {
        const token = (0, util_js_1.asString)((0, util_js_1.asRecord)(entry)?.token);
        const logprob = (0, util_js_1.asNumber)((0, util_js_1.asRecord)(entry)?.logProbability);
        return token === undefined || logprob === undefined ? [] : [{ token, logprob }];
    });
    const top = Array.isArray(result?.topCandidates) ? result.topCandidates : [];
    return rows(result?.chosenCandidates).map((row, i) => {
        const topLogprobs = rows((0, util_js_1.asRecord)(top[i])?.candidates);
        return topLogprobs.length ? { ...row, topLogprobs } : row;
    });
}
function mapFinish(finish, hasTools) {
    if (finish === 'MAX_TOKENS')
        return 'length';
    if (finish === 'SAFETY' || finish === 'RECITATION' || finish === 'BLOCKLIST' || finish === 'PROHIBITED_CONTENT')
        return 'content_filter';
    return hasTools ? 'tool' : 'stop';
}
