"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIHandler = exports.transportCapabilities = void 0;
exports.resetPolicyWarningForTests = resetPolicyWarningForTests;
const index_js_1 = require("./adapters/index.js");
const profiles_js_1 = require("./adapters/profiles.js");
const cloud_js_1 = require("./adapters/cloud.js");
const errors_js_1 = require("./errors.js");
const json_js_1 = require("./json.js");
const reasoning_js_1 = require("./reasoning.js");
const policy_js_1 = require("./policy.js");
const redact_js_1 = require("./redact.js");
const ratelimit_js_1 = require("./ratelimit.js");
const util_js_1 = require("./util.js");
/**
 * A *startup* notice, so it fires once per process rather than once per handler
 * — an app that builds a handler per request would otherwise flood its logs
 * with a message that says the same thing every time.
 */
let warnedNoPolicy = false;
/** Test seam: reset the once-per-process startup notice. */
function resetPolicyWarningForTests() {
    warnedNoPolicy = false;
}
/** Runtime feature detection for hosts that must pin a transport per endpoint. */
exports.transportCapabilities = Object.freeze({ connectionFetch: true });
class AIHandler {
    opts;
    static supportsConnectionFetch = true;
    active = 0;
    queue = [];
    lastStarted = 0;
    sessionRedactor = new redact_js_1.SessionRedactor();
    policy;
    constructor(opts) {
        this.opts = opts;
        const max = opts.limits?.maxConcurrent;
        if (max !== undefined && !(max === Infinity || (Number.isInteger(max) && max > 0))) {
            throw new errors_js_1.AIError('maxConcurrent must be a positive integer', { kind: 'invalid_request' });
        }
        this.policy = opts.policy ?? (0, policy_js_1.allowAllPolicy)();
        // `allowAllPolicy()` stays the default — a library must not decide an app's
        // governance — but "no policy configured" should be visible at runtime, not
        // only in a README paragraph. Passing an explicit policy (including
        // `allowAllPolicy()`) is the opt-out.
        if (!opts.policy && !opts.silencePolicyWarning && !warnedNoPolicy) {
            warnedNoPolicy = true;
            globalThis.console?.warn?.('[ai-nugget] No GovernancePolicy configured — every provider/model is allowed. ' +
                'Pass `policy` (e.g. allowlistPolicy(...)), or `policy: allowAllPolicy()` / `silencePolicyWarning: true` to accept this deliberately.');
        }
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
            throw new errors_js_1.AIError('Call ended without a result', { kind: 'invalid_response', provider: conn.provider });
        return result;
    }
    async *stream(conn, req) {
        const callId = createCallId();
        const startedAt = Date.now();
        const preflight = await this.preflight(callId, conn, req.model, req.metadata, req.providerOptions);
        if (!preflight.ok)
            return yield* this.failStream(callId, conn, req, startedAt, 1, preflight.error);
        // One idempotency key per logical call, reused across every retry attempt,
        // so a provider that supports it collapses a re-sent generation instead of
        // billing it twice (see `supportsIdempotencyKey` in the profile table).
        const keyed = withIdempotencyKey(preflight.resolved, callId);
        // Capture rate-limit headers from every attempt's response at the transport
        // seam, so no engine has to thread them through.
        let rateLimit;
        let requestId;
        const baseTransport = keyed.fetch;
        const resolved = {
            ...keyed,
            fetch: async (input, init) => {
                const res = await (baseTransport ?? globalThis.fetch)(input, init);
                rateLimit = (0, ratelimit_js_1.redactRateLimit)((0, ratelimit_js_1.parseRateLimitHeaders)(res.headers), text => this.redact(text));
                const id = (0, errors_js_1.providerRequestId)(res.headers);
                requestId = id && this.redact(id);
                return res;
            },
        };
        let adapterReq = req;
        if (req.mcpServers?.length) {
            const mcp = await this.resolveMcpServers(conn, req.mcpServers)
                .catch(error => ({ ok: false, error: (0, errors_js_1.fromUnknown)(error, conn.provider) }));
            if (!mcp.ok)
                return yield* this.failStream(callId, conn, req, startedAt, 1, mcp.error);
            adapterReq = { ...req, mcpServers: mcp.servers };
        }
        let acquired = false;
        let recorded = false;
        let attempt = 0;
        try {
            const adapter = (0, index_js_1.adapterFor)(conn.provider, resolved.baseUrl, conn.protocol);
            await this.acquire(req.signal);
            acquired = true;
            const maxAttempts = this.opts.retry?.maxAttempts ?? 3;
            let emittedStart = false;
            let emittedOutput = false;
            const stripInline = this.opts.stripInlineReasoning !== false;
            for (;;) {
                attempt += 1;
                rateLimit = undefined;
                requestId = undefined;
                // One stripper per attempt: a retried stream starts its tag state over.
                const stripper = stripInline ? (0, reasoning_js_1.createReasoningStripper)() : null;
                try {
                    for await (const event of adapter.stream(resolved, adapterReq)) {
                        if (event.type === 'start') {
                            if (!emittedStart) {
                                emittedStart = true;
                                yield { ...event, callId };
                            }
                            continue;
                        }
                        if (event.type === 'delta' || event.type === 'tool_call' || event.type === 'reasoning' ||
                            (event.type === 'context' && ['media', 'tool_arguments_delta', 'provider_event', 'provider_output', 'mcp_tool_use', 'mcp_tool_result'].includes(event.kind)))
                            emittedOutput = true;
                        if (event.type === 'delta' && stripper) {
                            // Inline reasoning never reaches `delta`; it rides the reasoning channel like a
                            // provider-native thinking field would.
                            const piece = stripper.push(event.text);
                            if (piece.reasoning)
                                yield { type: 'reasoning', text: piece.reasoning };
                            if (piece.visible)
                                yield { type: 'delta', text: piece.visible };
                            continue;
                        }
                        if (event.type === 'done') {
                            let result = rateLimit ? { ...event.result, rateLimit } : event.result;
                            if (requestId)
                                result = { ...result, requestId };
                            if (stripper) {
                                const tail = stripper.end();
                                if (tail.reasoning)
                                    yield { type: 'reasoning', text: tail.reasoning };
                                if (tail.visible)
                                    yield { type: 'delta', text: tail.visible };
                                if ((0, reasoning_js_1.containsReasoningBlock)(result.text)) {
                                    result = { ...result, text: (0, reasoning_js_1.stripReasoningBlocks)(result.text) };
                                }
                            }
                            await this.recordSuccess(callId, conn, req, startedAt, attempt, result);
                            recorded = true;
                            yield { ...event, result };
                            return;
                        }
                        yield event;
                    }
                    throw new errors_js_1.AIError('Provider did not emit a done event', { kind: 'invalid_response', provider: conn.provider });
                }
                catch (errorValue) {
                    const error = req.signal?.aborted ? new errors_js_1.AIError('Request was canceled', { kind: 'canceled', provider: conn.provider }) : (0, errors_js_1.fromUnknown)(errorValue, conn.provider);
                    if (requestId && !error.requestId)
                        error.requestId = requestId;
                    if (rateLimit && !error.rateLimit)
                        error.rateLimit = rateLimit;
                    // `emittedOutput` stops retries once any byte has reached the caller:
                    // never silently re-run a partially delivered answer.
                    if (!error.retryable || attempt >= maxAttempts || req.signal?.aborted || emittedOutput) {
                        recorded = true;
                        return yield* this.failStream(callId, conn, req, startedAt, attempt, error);
                    }
                    const delayMs = this.retryDelay(error, attempt);
                    yield { type: 'retry', attempt, reason: error.kind, delayMs };
                    try {
                        await (0, util_js_1.sleep)(delayMs, req.signal);
                    }
                    catch (sleepError) {
                        recorded = true;
                        return yield* this.failStream(callId, conn, req, startedAt, attempt, (0, errors_js_1.fromUnknown)(sleepError, conn.provider));
                    }
                }
            }
        }
        catch (errorValue) {
            recorded = true;
            return yield* this.failStream(callId, conn, req, startedAt, Math.max(1, attempt), (0, errors_js_1.fromUnknown)(errorValue, conn.provider));
        }
        finally {
            if (acquired)
                this.release();
            if (acquired && !recorded) {
                await this.recordFailure(callId, conn, req, startedAt, Math.max(1, attempt), new errors_js_1.AIError('Call canceled before completion', { kind: 'canceled', retryable: false, provider: conn.provider }));
            }
        }
    }
    /**
     * The shared pre-call preamble: policy check → key resolution → `beforeCall`
     * hook. Every entry point (`stream`, `embed`, `listModels`/`testConnection`)
     * runs exactly this sequence, so it lives once. Failures are *returned*, not
     * recorded — each caller owns its own telemetry shape (`recordFailure` for
     * chat/probe, `recordEmbed` for embeddings) and records the returned error.
     */
    async preflight(callId, conn, model, metadata, options) {
        if (conn.keyRef?.kind === 'literal')
            this.sessionRedactor.addSecret(conn.keyRef.value);
        for (const [name, value] of Object.entries(conn.headers ?? {})) {
            if (AUTH_HEADERS.has(name.toLowerCase()))
                this.sessionRedactor.addSecret(value.replace(/^Bearer\s+/i, ''));
        }
        // Passthrough options must not replace the governed target after approval.
        const tools = options?.tools;
        if ((options && Object.hasOwn(options, 'model') && options.model !== model) ||
            options?.mcp_servers !== undefined || (Array.isArray(tools) && tools.some(tool => tool?.type === 'mcp'))) {
            return { ok: false, error: new errors_js_1.AIError('Set model and mcpServers on the governed request', { kind: 'invalid_request', provider: conn.provider }) };
        }
        let policyResult;
        try {
            policyResult = this.policy.checkModel(conn.provider, model);
        }
        catch {
            return { ok: false, error: new errors_js_1.AIError('Model policy check failed', { kind: 'policy_blocked', provider: conn.provider }) };
        }
        if (!policyResult.allowed) {
            return { ok: false, error: new errors_js_1.AIError(policyResult.reason, { kind: 'policy_blocked', retryable: false, provider: conn.provider }) };
        }
        let resolved;
        try {
            resolved = await this.resolveConnection(conn);
        }
        catch (errorValue) {
            // Key resolution failures (missing/locked/denied) are a recorded outcome,
            // not an uncaught throw — the traceability contract covers them too.
            return { ok: false, error: (0, errors_js_1.fromUnknown)(errorValue, conn.provider) };
        }
        try {
            const info = {
                callId,
                connection: safeConnection(conn),
                provider: conn.provider,
                model,
                metadata: redactMetadata(metadata, text => this.redact(text)),
                resolved: safeResolved(resolved),
            };
            if (await this.opts.hooks?.beforeCall?.(info) === 'deny') {
                return { ok: false, error: new errors_js_1.AIError('Call denied by beforeCall hook', { kind: 'policy_blocked', retryable: false, provider: conn.provider }) };
            }
        }
        catch (errorValue) {
            // A throwing beforeCall hook is a recorded, redacted outcome too — not
            // an uncaught throw that skips telemetry and the redaction guarantee.
            return { ok: false, error: (0, errors_js_1.fromUnknown)(errorValue, conn.provider) };
        }
        return { ok: true, resolved };
    }
    /**
     * Governs and resolves provider-hosted MCP servers: each URL must pass
     * `policy.checkMcpServer` (when configured) and be `https://`, and each
     * token comes from the KeySource and is registered for redaction. Resolved
     * tokens ride an internal field the engines read; hooks never see them.
     */
    async resolveMcpServers(conn, servers) {
        const out = [];
        const names = new Set();
        for (const server of servers) {
            if (!server.name || names.has(server.name))
                throw new errors_js_1.AIError('MCP servers require unique names', { kind: 'invalid_request', provider: conn.provider });
            names.add(server.name);
            let url;
            try {
                url = new URL(server.url);
            }
            catch { /* rejected below */ }
            if (!url || url.protocol !== 'https:' || url.username || url.password || !/^https:\/\//i.test(server.url)) {
                return { ok: false, error: new errors_js_1.AIError(`MCP server ${server.name} must use an https:// URL`, { kind: 'invalid_request', retryable: false, provider: conn.provider }) };
            }
            const verdict = this.policy.checkMcpServer?.(conn.provider, { name: server.name, url: server.url }) ?? { allowed: true };
            if (!verdict.allowed)
                return { ok: false, error: new errors_js_1.AIError(verdict.reason, { kind: 'policy_blocked', retryable: false, provider: conn.provider }) };
            if (!server.authorization) {
                out.push(server);
                continue;
            }
            if (server.authorization.kind === 'literal')
                this.sessionRedactor.addSecret(server.authorization.value);
            const key = await this.opts.keySource.resolve(server.authorization);
            if (!key.ok)
                return { ok: false, error: new errors_js_1.AIError(`MCP server ${server.name} token unavailable: ${key.reason}`, { kind: 'key_unavailable', retryable: false, provider: conn.provider }) };
            if (!key.apiKey?.trim())
                throw new errors_js_1.AIError('MCP authorization requires a token', { kind: 'key_unavailable', provider: conn.provider });
            this.sessionRedactor.addSecret(key.apiKey);
            out.push({ ...server, [util_js_1.MCP_TOKEN]: key.apiKey ?? undefined });
        }
        return { ok: true, servers: out };
    }
    async *failStream(callId, conn, req, startedAt, attempts, error) {
        await this.recordFailure(callId, conn, req, startedAt, attempts, error);
        yield { type: 'error', error: this.redactedError(error) };
    }
    async listModels(conn, options = {}) {
        return this.runProbe(conn, '__listModels__', async (resolved) => {
            const adapter = (0, index_js_1.adapterFor)(conn.provider, resolved.baseUrl, conn.protocol);
            return adapter.listModels?.(resolved, options) ?? [];
        }, options.signal);
    }
    async testConnection(conn) {
        try {
            return await this.runProbe(conn, '__testConnection__', async (resolved) => {
                const adapter = (0, index_js_1.adapterFor)(conn.provider, resolved.baseUrl, conn.protocol);
                const health = await adapter.health?.(resolved);
                if (health) {
                    if (!health.ok)
                        throw new errors_js_1.AIError(health.detail ?? 'Connection failed', { kind: 'network', retryable: false, provider: conn.provider });
                    return { ok: true, message: health.detail ?? 'Connection healthy' };
                }
                await adapter.listModels?.(resolved);
                return { ok: true, message: 'Connection healthy' };
            });
        }
        catch (error) {
            return { ok: false, message: error instanceof Error ? this.redact(error.message) : 'Connection failed' };
        }
    }
    /**
     * Warm a connection so the first real call doesn't pay cold DNS/TLS and
     * (for a local daemon) process spin-up on the hot path. Runs a lightweight
     * health probe and never throws — call it once at boot. Combined with a CJS
     * `require` path it removes the cold-start "offline" false negative.
     */
    async prewarm(conn) {
        try {
            await this.testConnection(conn);
        }
        catch {
            // Warm-up only: a failure here just means the first real call pays the cost.
        }
    }
    /**
     * Chat that returns typed, validated output. Requests JSON mode, extracts the
     * JSON from the reply, and validates it against any Standard Schema validator
     * (Zod / Valibot / ArkType). On a validation miss it performs exactly one
     * corrective retry that shows the model its error, then throws
     * `invalid_response` if still invalid. No schema library is bundled — the
     * caller supplies the schema.
     */
    async chatParsed(conn, req, schema) {
        // A Standard JSON Schema validator (Zod 4.2+, Valibot, …) also yields the
        // provider-side schema, so constrained decoding matches what we validate.
        const derived = req.responseFormat ? undefined : (0, json_js_1.standardJsonSchema)(schema, 'output');
        const base = { ...req, responseFormat: req.responseFormat ?? (derived ? { type: 'json', schema: derived } : { type: 'json' }) };
        let result = await this.chat(conn, base);
        let validated = await validateWithSchema(schema, result.text);
        if (validated.ok)
            return { data: validated.value, result };
        const retry = {
            ...base,
            messages: [
                ...base.messages,
                { role: 'assistant', content: result.text },
                { role: 'user', content: `That response did not match the required schema (${validated.message}). Reply again with ONLY a valid JSON value that matches it.` },
            ],
        };
        result = await this.chat(conn, retry);
        validated = await validateWithSchema(schema, result.text);
        if (validated.ok)
            return { data: validated.value, result };
        throw new errors_js_1.AIError(`Model output failed schema validation: ${validated.message}`, { kind: 'invalid_response', provider: conn.provider });
    }
    /**
     * Produce embeddings through the same governed pipeline as chat: policy check,
     * key resolution, `beforeCall` hook, concurrency, and exactly one redacted
     * telemetry record. Throws a typed `invalid_request` error for providers whose
     * adapter has no `embed` (Anthropic, Google) rather than failing silently.
     */
    async embed(conn, req) {
        const callId = createCallId();
        const startedAt = Date.now();
        const inputChars = (Array.isArray(req.input) ? req.input : [req.input]).reduce((sum, text) => sum + text.length, 0);
        const fail = async (error) => {
            await this.recordEmbed(callId, conn, req, startedAt, { estimated: true }, inputChars, error);
            throw this.redactedError(error);
        };
        const preflight = await this.preflight(callId, conn, req.model, req.metadata, req.providerOptions);
        if (!preflight.ok)
            return fail(preflight.error);
        const resolved = preflight.resolved;
        let acquired = false;
        try {
            const adapter = (0, index_js_1.adapterFor)(conn.provider, resolved.baseUrl, conn.protocol);
            if (!adapter.embed) {
                throw new errors_js_1.AIError(`Provider ${conn.provider} does not support embeddings`, { kind: 'invalid_request', retryable: false, provider: conn.provider });
            }
            await this.acquire(req.signal);
            acquired = true;
            if (!req.input.length)
                throw new errors_js_1.AIError('Embedding input must not be empty', { kind: 'invalid_request', provider: conn.provider });
            const result = await adapter.embed(resolved, req);
            await this.recordEmbed(callId, conn, req, startedAt, result.usage, inputChars);
            return result;
        }
        catch (errorValue) {
            return fail((0, errors_js_1.fromUnknown)(errorValue, conn.provider));
        }
        finally {
            if (acquired)
                this.release();
        }
    }
    async recordEmbed(callId, conn, req, startedAt, usage, inputChars, error) {
        const costUsd = error ? undefined : this.price(conn.provider, req.model, usage);
        await this.record({
            callId,
            connectionId: conn.id,
            provider: conn.provider,
            model: req.model,
            startedAt,
            timing: { firstTokenMs: null, totalMs: Date.now() - startedAt },
            usage,
            finishReason: error ? (error.kind === 'canceled' ? 'canceled' : 'error') : 'stop',
            ...(error ? { error: { kind: error.kind, status: error.status, message: error.message } } : {}),
            attempts: 1,
            metadata: { ...req.metadata, operation: '__embed__' },
            promptChars: inputChars,
            responseChars: 0,
            ...(costUsd !== undefined ? { costUsd } : {}),
        });
    }
    async runProbe(conn, operation, action, signal) {
        const callId = createCallId();
        const startedAt = Date.now();
        const req = { model: operation, messages: [], metadata: { operation } };
        try {
            const preflight = await this.preflight(callId, conn, operation, req.metadata);
            if (!preflight.ok)
                throw preflight.error;
            const resolved = preflight.resolved;
            await this.acquire(signal);
            try {
                const value = await action(resolved);
                await this.recordSuccess(callId, conn, req, startedAt, 1, {
                    text: '',
                    finishReason: 'stop',
                    usage: { estimated: true },
                    timing: { firstTokenMs: null, totalMs: Date.now() - startedAt },
                    model: operation,
                    source: { provider: conn.provider, connectionId: conn.id, baseUrl: resolved.baseUrl },
                });
                return value;
            }
            finally {
                this.release();
            }
        }
        catch (errorValue) {
            const error = (0, errors_js_1.fromUnknown)(errorValue, conn.provider);
            await this.recordFailure(callId, conn, req, startedAt, 1, error);
            throw this.redactedError(error);
        }
    }
    async resolveConnection(conn) {
        if (conn.protocol !== undefined && !['chat-completions', 'responses', 'converse'].includes(conn.protocol)) {
            throw new errors_js_1.AIError('Unknown connection protocol', { kind: 'invalid_request', provider: conn.provider });
        }
        const baseUrl = (0, cloud_js_1.connectionBaseUrl)(conn);
        if (!baseUrl)
            throw new errors_js_1.AIError(`Provider ${conn.provider} requires baseUrl`, { kind: 'invalid_request', retryable: false, provider: conn.provider });
        let endpoint;
        try {
            endpoint = new URL(baseUrl);
        }
        catch {
            throw new errors_js_1.AIError('Invalid provider base URL', { kind: 'invalid_request', provider: conn.provider });
        }
        if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash || endpoint.search) {
            throw new errors_js_1.AIError('Expected an HTTP(S) base URL without credentials, query or fragment', { kind: 'invalid_request', provider: conn.provider });
        }
        const profile = (0, profiles_js_1.profileFor)(conn.provider, baseUrl);
        const keyRef = conn.keyRef ?? { kind: 'none' };
        const key = await this.opts.keySource.resolve(keyRef);
        if (!key.ok) {
            throw new errors_js_1.AIError(`API key unavailable: ${key.reason}`, { kind: 'key_unavailable', retryable: false, provider: conn.provider });
        }
        if (!key.authorize && !key.apiKey?.trim() && (keyRef.kind !== 'none' ||
            (!conn.keyRef && !profile.quirks?.keyOptional && !conn.fetch && !this.opts.fetch &&
                !Object.keys(conn.headers ?? {}).some(name => AUTH_HEADERS.has(name.toLowerCase()))))) {
            throw new errors_js_1.AIError('API key unavailable: missing', { kind: 'key_unavailable', provider: conn.provider });
        }
        this.sessionRedactor.addSecret(key.apiKey);
        const transport = conn.fetch ?? this.opts.fetch ?? globalThis.fetch;
        const authorize = key.authorize;
        const signedFetch = authorize ? async (input, init) => {
            const request = new Request(input, init);
            // Keep the engine-owned signal directly; Request creates a follower signal.
            const signal = init?.signal ?? request.signal;
            let signed;
            try {
                signed = await abortableAuthorization(authorize(request), signal);
            }
            catch {
                if (signal.aborted)
                    throw new errors_js_1.AIError('Request authorization canceled', { kind: 'canceled', retryable: false, provider: conn.provider });
                // Signer errors can contain SDK credential objects; never forward them.
                throw new errors_js_1.AIError('Request authorization failed', { kind: 'auth', retryable: false, provider: conn.provider });
            }
            if (signed.url !== request.url || signed.method !== request.method) {
                throw new errors_js_1.AIError('Request authorizer changed the endpoint or method', { kind: 'invalid_request', retryable: false, provider: conn.provider });
            }
            for (const name of AUTH_HEADERS) {
                this.sessionRedactor.addSecret(signed.headers.get(name)?.replace(/^Bearer\s+/i, ''));
            }
            return transport(signed, { signal });
        } : transport;
        return {
            ...conn,
            baseUrl: trimSlash(baseUrl),
            apiKey: key.apiKey,
            headers: (0, profiles_js_1.applyAuth)(conn.auth ? { ...profile, auth: conn.auth } : profile, key.apiKey, conn.headers ?? {}),
            fetch: async (input, init) => {
                const response = await signedFetch(input, init);
                if (!response.ok) {
                    // Scrub exact secrets before truncation, including opaque local host keys.
                    throw (0, errors_js_1.classify)(response.status, await response.text(), conn.provider, response.headers, text => this.redact(text));
                }
                return response;
            },
        };
    }
    async acquire(signal) {
        if (signal?.aborted)
            throw new errors_js_1.AIError('Request was canceled', { kind: 'canceled' });
        const max = this.opts.limits?.maxConcurrent ?? Number.POSITIVE_INFINITY;
        while (this.active >= max) {
            await new Promise((resolve, reject) => {
                let waiter;
                const onAbort = () => {
                    const index = this.queue.indexOf(waiter);
                    if (index >= 0)
                        this.queue.splice(index, 1);
                    reject(new errors_js_1.AIError('Call canceled while waiting for concurrency slot', { kind: 'canceled', retryable: false }));
                };
                if (signal?.aborted) {
                    reject(new errors_js_1.AIError('Call canceled while waiting for concurrency slot', { kind: 'canceled', retryable: false }));
                    return;
                }
                signal?.addEventListener('abort', onAbort, { once: true });
                waiter = { resolve, reject, signal, onAbort };
                this.queue.push(waiter);
            });
        }
        this.active += 1;
        const minInterval = this.opts.limits?.minIntervalMs ?? 0;
        const previousLastStarted = this.lastStarted;
        const wait = Math.max(0, previousLastStarted + minInterval - Date.now());
        const reserved = Date.now() + wait;
        this.lastStarted = reserved;
        try {
            if (wait)
                await (0, util_js_1.sleep)(wait, signal);
        }
        catch (error) {
            this.release();
            // Only undo our own reservation — a later caller may have already
            // paced itself off `reserved` and must keep that spacing.
            if (this.lastStarted === reserved)
                this.lastStarted = previousLastStarted;
            throw error;
        }
    }
    release() {
        this.active = Math.max(0, this.active - 1);
        while (this.queue.length) {
            const waiter = this.queue.shift();
            waiter.signal?.removeEventListener('abort', waiter.onAbort);
            if (waiter.signal?.aborted) {
                waiter.reject(new errors_js_1.AIError('Request was canceled', { kind: 'canceled' }));
                continue;
            }
            waiter.resolve();
            break;
        }
    }
    retryDelay(error, attempt) {
        const base = this.opts.retry?.baseDelayMs ?? 250;
        const max = this.opts.retry?.maxDelayMs ?? 30_000;
        if (error.retryAfterMs !== undefined)
            return Math.min(error.retryAfterMs, max);
        const exponential = Math.min(max, base * 2 ** Math.max(0, attempt - 1));
        return Math.min(max, Math.round(exponential * (0.75 + Math.random() * 0.5)));
    }
    price(provider, model, usage, serviceTier) {
        try {
            const cost = this.opts.pricing?.({ provider, model, usage: { ...usage }, ...(serviceTier ? { serviceTier } : {}) });
            return Number.isFinite(cost) ? cost : undefined;
        }
        catch {
            return undefined;
        }
    }
    async recordSuccess(callId, conn, req, startedAt, attempts, result) {
        const costUsd = req.model === '__listModels__' || req.model === '__testConnection__' ? undefined : this.price(conn.provider, req.model, result.usage, result.serviceTier);
        await this.record({
            callId,
            connectionId: conn.id,
            provider: conn.provider,
            model: req.model,
            startedAt,
            ...(result.returnedModel ? { returnedModel: this.redact(result.returnedModel) } : {}),
            ...(result.serviceTier ? { serviceTier: this.redact(result.serviceTier) } : {}),
            ...(result.requestId ? { requestId: result.requestId } : {}),
            timing: { ...result.timing },
            usage: { ...result.usage },
            finishReason: result.finishReason,
            attempts,
            metadata: req.metadata,
            promptChars: (0, util_js_1.promptChars)(req.messages),
            responseChars: result.text.length,
            ...(result.rateLimit ? { rateLimit: result.rateLimit } : {}),
            ...(costUsd !== undefined ? { costUsd } : {}),
        });
    }
    async recordFailure(callId, conn, req, startedAt, attempts, error) {
        await this.record({
            callId,
            connectionId: conn.id,
            provider: conn.provider,
            model: req.model,
            startedAt,
            timing: { firstTokenMs: null, totalMs: Date.now() - startedAt },
            usage: { estimated: true },
            finishReason: error.kind === 'canceled' ? 'canceled' : 'error',
            error: { kind: error.kind, status: error.status, message: error.message },
            attempts,
            metadata: req.metadata,
            promptChars: (0, util_js_1.promptChars)(req.messages),
            responseChars: 0,
            ...(error.requestId ? { requestId: this.redact(error.requestId) } : {}),
            ...(error.rateLimit ? { rateLimit: error.rateLimit } : {}),
        });
    }
    async record(record) {
        const redacted = redactRecord(record, (text) => this.redact(text));
        try {
            await this.opts.telemetry?.record(redacted);
        }
        catch { /* The independent afterCall hook still runs. */ }
        try {
            await this.opts.hooks?.afterCall?.(redacted);
        }
        catch {
            // Telemetry and afterCall hooks must not re-drive provider calls or turn
            // an already-completed model response into a retry.
        }
    }
    redact(text) {
        try {
            const safe = this.sessionRedactor.redact(text);
            return this.opts.redactor?.redact(safe) ?? safe;
        }
        catch {
            return REDACTED;
        }
    }
    redactedError(error) {
        return new errors_js_1.AIError(this.redact(error.message), {
            kind: error.kind,
            status: error.status,
            retryable: error.retryable,
            provider: error.provider,
            raw: error.raw === undefined ? undefined : this.redact(error.raw),
            requestId: error.requestId && this.redact(error.requestId),
            retryAfterMs: error.retryAfterMs,
            rateLimit: error.rateLimit,
            cause: this.redactedCause(error.cause),
        });
    }
    redactedCause(cause) {
        if (cause instanceof Error) {
            const redacted = new Error(this.redact(cause.message));
            redacted.name = this.redact(cause.name);
            redacted.stack = undefined;
            return redacted;
        }
        return typeof cause === 'string' ? this.redact(cause) : undefined;
    }
}
exports.AIHandler = AIHandler;
function redactRecord(record, redact) {
    return {
        ...record,
        error: record.error ? { ...record.error, message: redact(record.error.message) } : undefined,
        metadata: redactMetadata(record.metadata, redact),
    };
}
/**
 * Redacts metadata by round-tripping through JSON. Metadata is an app-supplied
 * passthrough and may contain values JSON cannot represent (BigInt, circular
 * references, functions); redaction must never throw, so a non-serializable
 * payload is replaced with a sentinel rather than crashing the telemetry path.
 */
function redactMetadata(metadata, redact) {
    if (!metadata)
        return undefined;
    try {
        // Unescape each value before exact matching. Never rewrite field names
        // merely because a short, local key occurs inside them.
        return JSON.parse(JSON.stringify(metadata), (key, value) => {
            if (AUTH_HEADERS.has(key.toLowerCase()) || /(?:^|[_-])(?:api[_-]?key|password|passwd|client[_-]?secret|private[_-]?key|secret[_-]?access[_-]?key|(?:auth|access|refresh|session)[_-]?token)$/i.test(key))
                return REDACTED;
            return typeof value === 'string' ? redact(value) : value;
        });
    }
    catch {
        return { redacted: true, note: 'metadata was not JSON-serializable' };
    }
}
function trimSlash(value) {
    return value.replace(/\/+$/, '');
}
/**
 * Drops the resolved API key *and* neutralizes the auth headers built from it,
 * so a `beforeCall` hook can inspect the endpoint but never the secret.
 * `keyRef` is scrubbed too — a `{ kind: 'literal' }` ref carries the plaintext
 * key, and hooks routinely log the whole object.
 */
function safeResolved(resolved) {
    const { apiKey: _apiKey, fetch: _fetch, headers, ...rest } = resolved;
    return { ...rest, ...safeKeyRef(resolved), headers: maskAuthHeaders(headers) };
}
/**
 * The caller's own `Connection`, with any plaintext `keyRef` masked. Hooks get
 * the connection so they can key off `id`/`provider`/`baseUrl`; they must never
 * be handed the secret, since logging `info.connection` for audit is the
 * obvious thing to do and would otherwise ship the key in clear text.
 */
function safeConnection(conn) {
    const { fetch: _fetch, headers, ...rest } = conn;
    return { ...rest, ...safeKeyRef(conn), ...(headers ? { headers: maskAuthHeaders(headers) } : {}) };
}
function safeKeyRef(conn) {
    if (conn.keyRef?.kind !== 'literal')
        return conn.keyRef === undefined ? {} : { keyRef: conn.keyRef };
    return { keyRef: { kind: 'literal', value: REDACTED } };
}
const REDACTED = '[REDACTED]';
/** Header names whose value is derived from the API key by {@link applyAuth}. */
const AUTH_HEADERS = new Set(['authorization', 'x-api-key', 'x-goog-api-key', 'api-key', 'x-amz-security-token', 'proxy-authorization', 'cookie', 'x-auth-token']);
function maskAuthHeaders(headers) {
    const masked = {};
    for (const [name, value] of Object.entries(headers)) {
        masked[name] = AUTH_HEADERS.has(name.toLowerCase()) ? REDACTED : value;
    }
    return masked;
}
/**
 * Attach a per-call `Idempotency-Key` for providers that honor one, so a retry
 * after a dropped connection can't be billed as a second generation. Only set
 * where the profile declares support, and never overrides a caller-supplied
 * header.
 */
function withIdempotencyKey(resolved, callId) {
    const profile = (0, profiles_js_1.profileFor)(resolved.provider, resolved.baseUrl);
    if (!profile.quirks?.supportsIdempotencyKey)
        return resolved;
    if (Object.keys(resolved.headers).some((name) => name.toLowerCase() === 'idempotency-key'))
        return resolved;
    return { ...resolved, headers: { ...resolved.headers, 'idempotency-key': callId } };
}
async function validateWithSchema(schema, text) {
    const value = (0, json_js_1.extractJson)(text);
    if (value === null)
        return { ok: false, message: 'no JSON found in model output' };
    const result = await schema['~standard'].validate(value);
    if (result.issues) {
        const message = result.issues.map((issue) => issue.message).join('; ');
        return { ok: false, message: message || 'validation failed' };
    }
    return { ok: true, value: result.value };
}
function createCallId() {
    return globalThis.crypto?.randomUUID?.() ?? `call_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}
/** A stalled SDK signer must not outlive the engine's timeout/cancellation. */
async function abortableAuthorization(pending, signal) {
    let abort;
    try {
        return await Promise.race([pending, new Promise((_resolve, reject) => {
                abort = () => reject(signal.reason);
                if (signal.aborted)
                    abort();
                else
                    signal.addEventListener('abort', abort, { once: true });
            })]);
    }
    finally {
        if (abort)
            signal.removeEventListener('abort', abort);
    }
}
