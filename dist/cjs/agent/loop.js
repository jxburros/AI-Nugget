"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.runAgent = runAgent;
exports.callsFromPromptJson = callsFromPromptJson;
const profiles_js_1 = require("../adapters/profiles.js");
const errors_js_1 = require("../errors.js");
const tokens_js_1 = require("../tokens.js");
const util_js_1 = require("../util.js");
const tools_js_1 = require("./tools.js");
function runAgent(opts) {
    let resolveResult;
    const result = new Promise((resolve) => {
        resolveResult = resolve;
    });
    const iterable = run(opts, resolveResult);
    let consuming = false;
    return {
        [Symbol.asyncIterator]() {
            consuming = true;
            return iterable[Symbol.asyncIterator]();
        },
        get result() {
            // A result-only consumer needs a driver too. Let a synchronous subscriber
            // take the iterator first, without buffering events or running twice.
            if (!consuming)
                queueMicrotask(() => {
                    if (consuming)
                        return;
                    consuming = true;
                    void (async () => {
                        for await (const event of iterable)
                            if (event.type === 'agent_done')
                                break;
                    })().catch(error => resolveResult(makeResult('', opts.messages, { estimated: true }, 0, 'error', errorInfo(error))));
                });
            return result;
        },
    };
}
/** Typed as a full record so a setting added to ModelSettings cannot be forgotten here. */
function modelSettings(opts) {
    return {
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
        topP: opts.topP,
        topK: opts.topK,
        seed: opts.seed,
        frequencyPenalty: opts.frequencyPenalty,
        presencePenalty: opts.presencePenalty,
        stopSequences: opts.stopSequences,
        speed: opts.speed,
        reasoningEffort: opts.reasoningEffort,
        includeReasoning: opts.includeReasoning,
        verbosity: opts.verbosity,
        parallelToolCalls: opts.parallelToolCalls,
        logprobs: opts.logprobs,
        endUserId: opts.endUserId,
        providerOptions: opts.providerOptions,
        promptCache: opts.promptCache,
    };
}
async function* run(opts, resolveResult) {
    const messages = [...opts.messages];
    const maxSteps = opts.budget?.maxSteps ?? 8;
    const agentSignal = createAgentSignal(opts.signal, opts.budget?.deadlineMs);
    let usage;
    let finalText = '';
    let step = 0;
    let settled = false;
    try {
        const toolMode = resolveToolMode(opts);
        yield emit(opts, { type: 'tool_mode', mode: toolMode });
        while (step < maxSteps) {
            if (step >= (opts.budget?.maxModelCalls ?? Infinity) || opts.budget?.maxTokens === 0)
                return yield* yieldDone('budget');
            step += 1;
            if (agentSignal.signal?.aborted)
                return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
            yield emit(opts, { type: 'step_start', step });
            const calls = [];
            let stepText = '';
            let providerState;
            let streamFailure;
            let truncated = false;
            // In promptJson mode a tool directive must not leak into the visible
            // stream, so directive-looking text is withheld from `delta` events (still
            // accumulated in `stepText` for parsing). Prose streams normally.
            const filter = toolMode === 'promptJson' ? new PromptJsonDeltaFilter() : undefined;
            const requestMessages = toolMode === 'promptJson' ? withPromptJsonInstruction(messages, opts.tools) : messages;
            for await (const event of opts.handler.stream(opts.connection, {
                model: opts.model,
                messages: requestMessages,
                tools: toolMode === 'native' ? opts.tools : undefined,
                ...modelSettings(opts),
                mcpServers: opts.mcpServers,
                signal: agentSignal.signal,
                metadata: { ...opts.metadata, agentStep: step },
            })) {
                if (event.type === 'delta') {
                    stepText += event.text;
                    if (filter) {
                        const visible = filter.push(event.text);
                        if (visible)
                            yield emit(opts, { type: 'delta', text: visible });
                        continue;
                    }
                }
                if (event.type === 'context' && event.kind === 'stream_anomaly')
                    truncated = true;
                if (event.type === 'tool_call')
                    calls.push(event.call);
                if (event.type === 'error')
                    streamFailure = event.error;
                if (event.type === 'done') {
                    providerState = event.result.providerState;
                    stepText = event.result.text;
                    if (event.result.finishReason === 'length' || event.result.finishReason === 'content_filter') {
                        streamFailure = new errors_js_1.AIError('Model turn stopped before completion: ' + event.result.finishReason, { kind: 'invalid_response', retryable: false });
                    }
                    usage = usage ? (0, tokens_js_1.mergeUsage)(usage, event.result.usage) : event.result.usage;
                    if (toolMode === 'promptJson' && calls.length === 0)
                        calls.push(...callsFromPromptJson(stepText));
                }
                yield emit(opts, event);
            }
            // If withheld text turned out not to be a real directive, flush it so the
            // user still sees the model's answer.
            if (filter && calls.length === 0) {
                const flushed = filter.flush();
                if (flushed)
                    yield emit(opts, { type: 'delta', text: flushed });
            }
            // A handler-level failure (auth, policy, cancel, exhausted retries) must
            // stop the loop honestly rather than looking like an empty completion.
            if (streamFailure)
                return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : streamFailure.kind === 'canceled' ? 'canceled' : 'error', errorInfo(streamFailure));
            if (truncated && calls.length)
                throw new errors_js_1.AIError('Incomplete tool turn', { kind: 'invalid_response', retryable: false });
            if (new Set(calls.map(call => call.id)).size !== calls.length) {
                throw new errors_js_1.AIError('Duplicate tool call IDs in one turn', { kind: 'invalid_response', retryable: false });
            }
            finalText = stepText;
            messages.push(toolMode === 'promptJson'
                ? { role: 'assistant', content: stepText }
                : { role: 'assistant', content: stepText, providerState, toolCalls: calls.length ? calls : undefined });
            if (agentSignal.signal?.aborted)
                return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
            if (calls.length === 0)
                return yield* yieldDone('finished');
            for (const call of calls) {
                if (agentSignal.signal?.aborted)
                    return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
                const tool = opts.tools.find((candidate) => candidate.name === call.name);
                if (!tool) {
                    yield* appendToolError(opts, messages, step, call, `Unknown tool: ${call.name}`);
                    continue;
                }
                const validation = await (0, tools_js_1.validateToolInput)(tool, call);
                if (!validation.ok) {
                    yield* appendToolError(opts, messages, step, call, validation.message);
                    continue;
                }
                if (agentSignal.signal?.aborted)
                    return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
                let args = validation.args;
                const requiresApproval = tool.sideEffects || opts.approvalMode === 'all';
                if (requiresApproval) {
                    if (!opts.approval) {
                        yield* appendToolDenied(opts, messages, step, call, 'No approval gate configured');
                        continue;
                    }
                    const approval = await waitForApproval(opts.approval({ call, tool, step, signal: agentSignal.signal }), agentSignal.signal);
                    if (agentSignal.signal?.aborted)
                        return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
                    if (approval === 'deny') {
                        yield* appendToolDenied(opts, messages, step, call, 'Denied by approval gate');
                        continue;
                    }
                    if (approval !== 'allow') {
                        const modified = await (0, tools_js_1.validateToolInput)(tool, { ...call, arguments: approval.modifiedArguments });
                        if (!modified.ok) {
                            yield* appendToolError(opts, messages, step, call, modified.message);
                            continue;
                        }
                        args = modified.args;
                    }
                }
                yield emit(opts, { type: 'tool_start', step, call });
                if (agentSignal.signal?.aborted)
                    return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
                let executed;
                try {
                    const result = await tool.execute(args, {
                        signal: agentSignal.signal ?? new AbortController().signal,
                        callId: call.id,
                        step,
                        metadata: opts.metadata,
                    });
                    executed = { ok: true, result };
                }
                catch (error) {
                    executed = { ok: false, message: error instanceof Error ? error.message : 'Tool failed' };
                }
                if (!executed.ok) {
                    yield* appendToolError(opts, messages, step, call, executed.message);
                    continue;
                }
                try {
                    // Guard against a tool returning `undefined` (JSON.stringify(undefined)
                    // is the value `undefined`, not a string) — an unguarded value here
                    // used to crash the next step's message mapper and kill the whole run.
                    const serialized = JSON.stringify(executed.result) ?? 'null';
                    messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: formatToolResult(serialized, opts.toolResult) });
                    // A tool that returns a structured `{ ok: false, ... }` is a recoverable
                    // error the model should react to — surface it as an error result.
                    const record = (0, util_js_1.asRecord)(executed.result);
                    const isError = record?.ok === false;
                    yield emit(opts, { type: 'tool_result', step, call, result: executed.result, isError });
                }
                catch (error) {
                    const message = error instanceof Error ? error.message : 'Tool result was not serializable';
                    yield* appendToolError(opts, messages, step, call, message);
                }
            }
            const totalTokens = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
            if (agentSignal.signal?.aborted)
                return yield* yieldDone(agentSignal.timedOut() ? 'deadline' : 'canceled');
            if (opts.budget?.maxTokens !== undefined && totalTokens >= opts.budget.maxTokens)
                return yield* yieldDone('budget');
            await (0, util_js_1.sleep)(0, agentSignal.signal);
        }
        return yield* yieldDone('max_steps');
    }
    catch (error) {
        const stopReason = agentSignal.timedOut() ? 'deadline' : (agentSignal.signal?.aborted || (error instanceof errors_js_1.AIError && error.kind === 'canceled')) ? 'canceled' : 'error';
        const result = makeResult(finalText, messages, usage ?? { estimated: true }, step, stopReason, stopReason === 'error' ? errorInfo(error) : undefined);
        settled = true;
        resolveResult(result);
        yield emit(opts, { type: 'agent_done', result });
    }
    finally {
        agentSignal.dispose();
        if (!settled) {
            const result = makeResult(finalText, messages, usage ?? { estimated: true }, step, 'canceled');
            resolveResult(result);
        }
    }
    function* yieldDone(stopReason, error) {
        const result = makeResult(finalText, messages, usage ?? { estimated: true }, step, stopReason, error);
        settled = true;
        resolveResult(result);
        yield emit(opts, { type: 'agent_done', result });
    }
}
async function waitForApproval(pending, signal) {
    if (!signal)
        return pending;
    let cancel;
    try {
        return await Promise.race([pending, new Promise((_, reject) => {
                cancel = () => reject(new errors_js_1.AIError('Approval canceled', { kind: 'canceled' }));
                if (signal.aborted)
                    cancel();
                else
                    signal.addEventListener('abort', cancel, { once: true });
            })]);
    }
    finally {
        signal.removeEventListener('abort', cancel);
    }
}
function emit(opts, event) {
    opts.onEvent?.(event);
    return event;
}
function makeResult(finalText, messages, usage, steps, stopReason, error) {
    return error ? { finalText, messages, usage, steps, stopReason, error } : { finalText, messages, usage, steps, stopReason };
}
function errorInfo(error) {
    if (error instanceof errors_js_1.AIError)
        return { kind: error.kind, message: error.message };
    return { kind: 'tool_error', message: error instanceof Error ? error.message : 'Agent run failed' };
}
/**
 * Applies the optional size cap and untrusted-content framing to a serialized
 * tool result before it re-enters the model's context.
 */
function formatToolResult(serialized, opts) {
    let out = serialized;
    const max = opts?.maxChars === undefined ? undefined : Math.max(0, Math.floor(opts.maxChars));
    if (max !== undefined && out.length > max) {
        out = `${out.slice(0, max)}\n…[truncated ${out.length - max} chars]`;
    }
    if (opts?.wrapUntrusted) {
        out = out.replace(/</g, '\\u003c');
        out = `<untrusted_tool_output>\n${out}\n</untrusted_tool_output>`;
    }
    return out;
}
/**
 * Withholds a promptJson tool directive from the visible `delta` stream. Once
 * the leading non-whitespace character is known: a `{`, `[`, or fence marks a
 * directive candidate whose text is buffered (never streamed); anything else is
 * prose that streams through untouched. `flush()` returns any buffered text when
 * the stream ended without yielding a parsed directive.
 */
class PromptJsonDeltaFilter {
    decided = false;
    withhold = false;
    buffer = '';
    push(text) {
        if (!this.decided) {
            this.buffer += text;
            const lead = this.buffer.replace(/^\s+/, '');
            if (lead.length === 0)
                return '';
            this.decided = true;
            this.withhold = /^[[{`]/.test(lead);
            if (this.withhold)
                return '';
            const flushed = this.buffer;
            this.buffer = '';
            return flushed;
        }
        if (this.withhold) {
            this.buffer += text;
            return '';
        }
        return text;
    }
    flush() {
        if (!this.withhold)
            return '';
        const out = this.buffer;
        this.buffer = '';
        return out;
    }
}
function* appendToolError(opts, messages, step, call, message) {
    const result = { error: message };
    messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: formatToolResult(JSON.stringify(result), opts.toolResult) });
    yield emit(opts, { type: 'tool_result', step, call, result, isError: true });
}
function* appendToolDenied(opts, messages, step, call, reason) {
    messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: formatToolResult(JSON.stringify({ denied: true, reason }), opts.toolResult) });
    yield emit(opts, { type: 'tool_denied', step, call, reason });
}
function resolveToolMode(opts) {
    if (!opts.tools.length)
        return 'none';
    const mode = opts.toolMode ?? 'auto';
    if (mode !== 'auto')
        return mode;
    // A model that actually advertises tool support gets native tool-calling even
    // on a local runtime whose profile is conservatively `nativeTools: false`.
    if (opts.modelCapabilities?.includes('tools'))
        return 'native';
    return (0, profiles_js_1.profileFor)(opts.connection.provider, opts.connection.baseUrl).capabilities.nativeTools ? 'native' : 'promptJson';
}
function withPromptJsonInstruction(messages, tools) {
    // Include each tool's parameter schema, not just its description, so the model
    // knows the argument shape instead of guessing it (FR‑3).
    const catalog = tools
        .map((tool) => `- ${tool.name}: ${tool.description}\n  parameters: ${JSON.stringify(tool.parameters)}`)
        .join('\n');
    return [
        {
            role: 'system',
            content: `When you need tools, respond only with JSON. For one tool: {"tool":"name","input":{...}}. For several in one turn: {"tools":[{"tool":"name","input":{...}}]}. The "input" object must match the tool's parameters schema. Available tools:\n${catalog}`,
        },
        ...messages.map(toPromptJsonMessage),
    ];
}
function toPromptJsonMessage(message) {
    if (message.role === 'tool') {
        return {
            role: 'user',
            content: `Tool ${message.name ?? message.toolCallId ?? 'unknown'} returned: ${textContent(message.content)}`,
        };
    }
    return {
        role: message.role,
        content: message.content,
    };
}
/**
 * Parses a promptJson tool directive into zero or more calls. Accepts the single
 * form ({"tool","input"}), the batched form ({"tools":[...]}), and a bare array
 * of directives, so a promptJson-mode model can request several tools per turn
 * just like native tool-calling can. Malformed entries are skipped, not thrown.
 */
function callsFromPromptJson(text) {
    // Never interpret an example embedded in prose or a truncated batch as a command.
    const trimmed = text.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(trimmed);
    let value;
    try {
        value = JSON.parse(fenced?.[1] ?? trimmed);
    }
    catch {
        return [];
    }
    if (!value || typeof value !== 'object')
        return [];
    const entries = Array.isArray(value)
        ? value
        : Array.isArray(value.tools)
            ? value.tools
            : [value];
    const calls = [];
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry))
            continue;
        const record = entry;
        const name = record.tool ?? (Object.hasOwn(record, 'input') || Object.hasOwn(record, 'arguments') ? record.name : undefined);
        if (typeof name !== 'string' || !name)
            continue;
        const input = Object.hasOwn(record, 'input') ? record.input : Object.hasOwn(record, 'arguments') ? record.arguments : {};
        calls.push({
            id: randomId(), name, arguments: input,
            raw: JSON.stringify(input),
        });
    }
    return calls;
}
function randomId() {
    return globalThis.crypto?.randomUUID?.() ?? `tool_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}
function textContent(content) {
    if (typeof content === 'string')
        return content;
    if (!content)
        return '';
    return content.filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n');
}
function createAgentSignal(signal, deadlineMs) {
    if (!signal && deadlineMs === undefined)
        return { signal: undefined, timedOut: () => false, dispose: () => undefined };
    const controller = new AbortController();
    let didTimeOut = false;
    let timer;
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
        if (signal.aborted)
            onAbort();
        else
            signal.addEventListener('abort', onAbort, { once: true });
    }
    if (deadlineMs !== undefined) {
        timer = setTimeout(() => {
            didTimeOut = true;
            controller.abort(new errors_js_1.AIError(`Agent deadline exceeded after ${deadlineMs}ms`, { kind: 'budget_exceeded', retryable: false }));
        }, deadlineMs);
    }
    return {
        signal: controller.signal,
        timedOut: () => didTimeOut,
        dispose() {
            if (timer)
                clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
        },
    };
}
