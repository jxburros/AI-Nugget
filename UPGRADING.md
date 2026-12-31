# Upgrading

## 0.8.2 → 0.8.3

New settings are optional and nothing extra is sent unless you use them. Three
existing behaviors change:

- **Claude Opus/Sonnet 5.6 and Fable/Mythos 5.2** now get adaptive thinking and
  omit `temperature`/`topP`, as other current Claude models already did. Earlier
  versions sent settings these models reject. Forced tool choice and
  `reasoningEffort: 'none'` fail locally on them with `invalid_request`.
- **Gemini 4** maps `xhigh`/`max` to its `xhigh` level instead of `high` (Carbon
  stays at `high`), and `none`/`minimal` to `low`. Expect more thinking tokens
  if you already ask for `xhigh` or `max`.
- **Responses:** `providerOptions.reasoning` and `providerOptions.text` now merge
  with `reasoningEffort` and `responseFormat` instead of replacing them.

You may also see new `setting_unsupported` context events, including when a
modern Claude model drops `temperature` or `topP`. If you `switch` over
`toolChoice` or list provider names exhaustively, add the new values. A provider
name you used through the `openai-compat` fallback (such as `novita` with a
`baseUrl`) now resolves to its profile: a key becomes required and the agent
loop's `auto` mode uses native tools.

## 0.8.1 → 0.8.2

Check these behavior changes before deploying.

- `envConnection()` derives a provider-specific key variable, such as `ANTHROPIC_API_KEY`. Key-optional runtimes default to no key. Set `AI_KEY_ENV` to the variable **name** for a custom hosted URL. This prevents an implicit OpenAI credential from following an endpoint change. See [configuration](docs/recipes.md#env-based-connection-setup) for opt-in strict checks.
- Hosted connections with no auth source can now fail with `key_unavailable` before any network call. For intentionally anonymous endpoints set `keyRef: { kind: 'none' }`. Supply a plain HTTP(S) base URL without credentials, query parameters or fragments. Explicitly configure an unknown compatible provider with a base URL.
- Supply `model` and `mcpServers` on the request. Attempts to override the target or inject MCP servers through `providerOptions` are rejected.
- Handle `mode: 'none'` in exhaustive `tool_mode` event switches for empty tool lists. The input `toolMode` options are unchanged. Prompt JSON commands must occupy the whole reply, optionally in one JSON fence. Invalid arguments, incomplete tool turns and duplicate IDs cannot execute as complete calls. Review [validation and defaults](docs/agent-loop.md) for stricter checks.
- Check cost calculation. Cached reads and writes are included in input totals, and reported reasoning tokens count toward output. Avoid billing subsets twice. Missing breakdowns remain optional.
- Model lists may contain more entries. Unsupported catalogs return an empty list, malformed catalogs fail and an unavailable health probe cannot confirm success. Pass a signal to cancel discovery.
- Credentials as short as a single character now receive exact-match redaction. Short or common keys can obscure unrelated diagnostic text.

## 0.7.5 → 0.8.0

**Read this before updating if you use Perplexity or price Anthropic/Bedrock usage.**

- **Perplexity endpoint (breaking for `perplexity` connections).** Perplexity
  ended Sonar Chat Completions support on 2026-09-27; the old endpoint still
  answers for now by converting requests into Agent API calls. The `perplexity`
  profile now defaults to the Orchestrator Chat Completions API,
  `https://api.perplexity.ai/orchestrator/v1`, which:
  - takes catalog model IDs (`creator/model`, e.g. `perplexity/sonar`), not `sonar`;
  - returns citations as `url_citation` annotations rather than a `citations` array;
  - honors `stream_options.include_usage`, strict `json_schema`, `max_completion_tokens`
    and `reasoning_effort` (`none` … `max`).

  To keep the pre-0.8 behavior, pin it on the connection:

  ```ts
  const pplx = { id: 'pplx', provider: 'perplexity', baseUrl: 'https://api.perplexity.ai', keyRef };
  ```

  For Perplexity's Agent API instead, use `protocol: 'responses'` with
  `baseUrl: 'https://api.perplexity.ai/v1'`.
- **`usage.inputTokens` is now the total prompt size everywhere.** Anthropic and
  Bedrock Converse report cache reads/writes outside their own input count; the
  nugget now adds them back in and exposes the split as `cachedInputTokens` and
  `cacheWriteTokens`. A `pricing` hook that charged `inputTokens` at the full
  rate and cache tokens separately must subtract them first.
- **Tool definitions on the wire.** Chat Completions and Responses requests now
  send only a tool's `name`, `description` and `parameters`. Extra properties on
  a tool object (`sideEffects`, the new `input` schema) are no longer serialized.
- Everything else is additive: `promptCache`, `mcpServers`, `rateLimit` on
  results/errors/telemetry, `defineTool({ input })`, the `open-responses`
  profile, `GovernancePolicy.checkMcpServer`, plus the 2026-11-10 provider,
  multimodal and reasoning additions listed in the [changelog](./CHANGELOG.md).

## 0.7.4 → 0.7.5

Existing connections keep their protocol and URLs. New profiles, `Connection.cloud`,
`Connection.protocol`, `Connection.auth`, `KeySource` request signing and
`HandlerOptions.fetch` are additive. See [cloud providers](docs/cloud-providers.md).
Copy `providerState` onto assistant messages in custom tool loops; `runAgent`
already does so. New profiles without a lightweight probe report that limitation
in `testConnection`; validate with an explicit model call.

Responses and Converse reject truncated terminal responses and malformed tool
arguments. New live-smoke tool checks require actual tool execution and a clean
finish; an unused tool or exhausted step budget no longer counts as a pass.

## 0.7.3 → 0.7.4

No changes: 0.7.4 republishes the 0.7.3 package contents after a release-pipeline fix.

## 0.7.2 → 0.7.3

No changes: 0.7.3 republishes the 0.7.2 package contents after a release-pipeline fix.

## 0.7.1 → 0.7.2

No code changes required. `package.json` gains a `typesVersions` entry so
TypeScript on classic `node10` resolution can find the `/agent` types; consumers
on `node16`/`nodenext`/`bundler` resolve exactly as before.

## 0.7.0 → 0.7.1

Custom Anthropic tool loops should copy `result.providerState` onto their assistant
messages to preserve signed thinking; `runAgent` already does this. Sampling fields
are omitted on known modern Claude models. Native JSON schemas replace forced JSON
tools there; schema-less requests disclose an instruction-only downgrade. Explicit
unsupported forced-tool and thinking-off choices fail with `invalid_request`.

## 0.6.x → 0.7.0

**Backward-compatible for ordinary consumers.** Two additive changes and one
default-behaviour change worth knowing about:

- **Inline reasoning is stripped by default.** A model that writes
  `<think>…</think>` (or `<thinking>`, `<reasoning>`, `<|begin_of_thought|>`)
  into its answer no longer has that text in `delta` events or
  `ChatResult.text`; it arrives as `{ type: 'reasoning', text }` events, the
  same channel a provider-native thinking field already used. If your app
  parsed or displayed those tags itself, either delete that code or pass
  `new AIHandler({ stripInlineReasoning: false })` to keep the raw text.

- **`ChatRequest.reasoningEffort`** (and `AgentOptions.reasoningEffort`) — a
  new optional field. Nothing is sent to any provider unless you set it. If you
  already pass `reasoning_effort` / `thinking` / `thinkingConfig` / `think`
  through `providerOptions`, that keeps winning on collision.
- **A new `context` stream event, `reasoning_effort_disabled_for_tools`** — the
  `openaiChat` engine emits it when it retried a tool-using request with
  `reasoning_effort: 'none'` after OpenAI refused the first attempt. Ignoring
  it keeps the old behaviour minus the 400. If you *want* the hard failure
  instead (to route to `/v1/responses` yourself), set `reasoningEffort: 'none'`
  explicitly on tool-using turns — then no retry happens and any 400 is yours.

## 0.5.x → 0.6.0

Behavior-compatible for ordinary consumers, with **two things worth checking**.

### 1. `not_found` is a new `AIErrorKind`

404 and 410 responses now classify as `not_found` instead of
`invalid_request`, so a wrong `baseUrl`/model or a misrouted edge is
distinguishable from a malformed request body. It is non-retryable by default.

- **If you `switch` exhaustively over `AIErrorKind`** (with a `never` default),
  TypeScript will require a new branch. Map it like `auth`/`key_unavailable` —
  it's a *server-side configuration* problem, not the caller's fault:

  ```ts
  case 'not_found': return { status: 502, message: 'The AI service is not configured correctly.' };
  ```

- **If you switch non-exhaustively** with a fallback, nothing breaks: a 404 that
  used to produce "that request was invalid" now falls into your default branch
  instead. That is the intended improvement, but check the resulting message
  still reads correctly.

### 2. A startup notice when no policy is configured

`new AIHandler({ keySource })` with no `policy` now logs one line at
construction: every provider and model is allowed. `allowAllPolicy()` is still
the default — nothing is blocked. To silence it, say what you mean:

```ts
new AIHandler({ keySource, policy: allowAllPolicy() });        // deliberate, no warning
new AIHandler({ keySource, silencePolicyWarning: true });      // same, if you prefer
```

### Also new, no action required

- **`Connection.provider` is now typed** `KnownProvider | (string & {})`. You get
  autocomplete and typo-catching; arbitrary strings still compile and still
  resolve through `openai-compat`.
- **`beforeCall` hooks get a scrubbed connection.** `info.connection.keyRef` is
  masked for literal refs, and `info.resolved.headers` masks auth headers. If a
  hook was reading `info.connection.keyRef.value` to get the key — don't; resolve
  it through your `KeySource` instead.
- **`Idempotency-Key` on OpenAI requests.** One key per logical call, reused
  across retries. A header you set yourself on `Connection.headers` wins.
- **New `context` stream events**: `json_mode_downgraded` (Google/Anthropic drop
  JSON mode when tools are present) and `stream_anomaly` on all four engines
  (previously `openaiChat` only). Both are informational; ignoring them keeps
  the old behavior.
- **Documentation moved.** `README.md` is now a front door; reference material
  lives under `docs/` (`providers`, `reliability`, `security`, `agent-loop`,
  `recipes`, `integrations`, `distribution`). Deep links into the old README
  anchors will need updating.

## 0.4.x → 0.5.0

**0.5.0 is backward-compatible.** Every change below is additive — new optional
fields, new methods, new exports, and a new `require` entry point. No existing
signature changed and no default behavior changed, so an app on 0.4.x can bump
without code edits and adopt the new capabilities as needed.

The numbers in brackets are the suggestion numbers from the AI Server Studio
production friction report ([`docs/archive/2026-08-09-ai-server-studio-friction-report.md`](./docs/archive/2026-08-09-ai-server-studio-friction-report.md)),
so you can trace each change back to the friction it resolves.

### Packaging

- **[1] Dual ESM + CommonJS build.** The package now exposes a `require`
  condition (`dist/cjs/`) in addition to ESM. CommonJS hosts can
  `const { AIHandler } = require('@jxburros/ai-nugget')` with no dynamic-import
  shim. ESM consumers are unaffected.
- **[2] Vendorable compiled output.** `npm run build:nugget` now emits both
  `nugget/src` (TypeScript) and `nugget/dist` (compiled ESM `.js` + `.d.ts`), so
  bundlers that can't resolve `.ts` via `.js`-suffixed imports (e.g. Turbopack)
  can vendor `nugget/dist`.

### Requests & providers

- **[4] `ChatRequest.providerOptions`.** A provider-native passthrough merged
  into the outgoing request body (shallow top-level; one level deep into Ollama
  `options` and Google `generationConfig`). Reach fields the nugget doesn't
  model — Ollama `num_ctx`/`keep_alive`, OpenAI `reasoning_effort`, Anthropic
  `thinking`, Google `safetySettings` — without waiting for a release.
- **[16] `Connection.idleTimeoutMs`.** An idle timeout for streams, distinct from
  the total `timeoutMs`: it aborts only when no chunk arrives for that long, and
  resets on every chunk — so a slow-but-healthy long local generation isn't
  killed mid-stream.
- **[17] `reasoning` stream events.** Reasoning/thinking tokens (Anthropic
  `thinking_delta`, OpenAI `reasoning_content`, Gemini `thought` parts, Ollama
  `thinking`) surface as `{ type: 'reasoning', text }` instead of being dropped
  or blended into `delta`.
- **[18] `listModels()` for Anthropic & Google.** Both now query the real
  endpoints (`/v1/models`, `/v1beta/models`) instead of returning `[]`.
- **[19] Faster Ollama discovery.** `/api/show` probes run with bounded
  concurrency instead of serially.
- **[20] New provider profiles + Azure api-version override.** Added `cerebras`,
  `moonshot`, `cohere`, and `perplexity`. The Azure `api-version` is now
  overridable per call via `providerOptions.apiVersion` (default unchanged).
- **[21] Safer URL joining** in the `openai-compat` engine (no accidental double
  slash even if `baseUrl` ends in `/`).
- **[23] Embeddings.** `AIHandler.embed(conn, req)` plus `EmbedRequest` /
  `EmbedResult`, implemented for Ollama (`/api/embed`) and OpenAI-compatible
  providers (`/embeddings`) — through the same policy/key/telemetry pipeline as
  chat. Providers without embeddings throw a typed `invalid_request` error.

### Structured output & typed results

- **[15] `AIHandler.chatParsed(conn, req, schema)`.** Requests JSON, extracts it,
  and validates against any [Standard Schema](https://standardschema.dev)
  validator (Zod / Valibot / ArkType) — with one automatic corrective retry on a
  validation miss. No schema library is bundled; you pass your own.

### Agent loop (`@jxburros/ai-nugget/agent`)

- **[5] Option passthrough.** `AgentOptions` now forwards `temperature`,
  `maxTokens`, `topP`, `stopSequences`, and `providerOptions` to every turn.
- **[6] Capability-aware `toolMode`.** `AgentOptions.modelCapabilities` — when
  `toolMode: 'auto'`, a model advertising `"tools"` uses native tool-calling even
  on a local runtime whose profile default is `promptJson`.
- **[7] No leaked directives + `tool_mode` event.** In `promptJson` mode, tool
  directives are withheld from the visible `delta` stream, and a `tool_mode`
  event discloses the resolved protocol.
- **[8] Parameter schemas in the `promptJson` prompt**, so the model isn't
  guessing argument shape.
- **[9] `undefined` tool results no longer crash a run.**
- **[10] `AgentResult.error`** is populated when `stopReason === 'error'`.
- **[11] Structured tool errors.** A tool returning `{ ok: false, ... }` is
  surfaced with `isError: true` so the model can recover in-turn.
- **[12] `AgentOptions.toolResult`.** Opt-in `maxChars` cap and `wrapUntrusted`
  framing for tool results re-entering context.
- **[14] `AgentOptions.approvalMode: 'all'`.** Gate every tool (not just
  `sideEffects` ones) so `tool_denied` is reachable without per-tool flags.

### Handler, telemetry & security

- **[3] `AIHandler.prewarm(conn)`.** A no-throw warm-up (health probe) to move
  cold DNS/TLS/daemon-spin-up cost off the first real call.
- **[22] `CallInfo.resolved`.** The `beforeCall` hook now receives the resolved
  connection (base URL + headers, key omitted) so it can validate the effective
  endpoint — e.g. a request-time SSRF re-check — without hijacking `keySource`.
- **[24] `HandlerOptions.pricing`.** An optional cost estimator whose result is
  recorded on `CallRecord.costUsd`.

### Tooling & hygiene

- **[25]** Assistant messages with both content parts and tool calls no longer
  drop their text/image parts on replay (Anthropic & Google); dead `role:'tool'`
  branches removed; the `403 → non-retryable` policy is documented; ESLint and
  Vitest coverage are wired up (`npm run lint`, `npm run test:coverage`).

### Not changed (deliberately)

- No provider policy ships as a library default (blocklists/allowlists remain the
  app's configuration at the seam).
- Zero runtime dependencies — everything above is implemented with the isomorphic
  core (`fetch`/`ReadableStream`/`AbortController`/`TextDecoder`) only.
