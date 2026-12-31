# AI Nugget

<img src="assets/ai-nugget-logo.png" alt="AI Nugget official logo" width="180" />

**Version 0.8.3** · [Audit and integration notes](docs/studio-audit.md) · [What's new in 0.8.0](#whats-new-in-080) · [What's changed in 0.7.x](#whats-changed-in-07x) · [Changelog](./CHANGELOG.md) · [Upgrading](./UPGRADING.md)

A small, zero-dependency, isomorphic TypeScript nugget for talking to AI model
providers through one pipeline:

```text
policy → key resolution → beforeCall hook → concurrency/retry → provider adapter → redacted telemetry
```

41 provider profiles over 6 protocol engines. Runs identically in Node, the
browser main thread, and Web Workers using only `fetch`, `ReadableStream`,
`AbortController`, and `TextDecoder`. MIT licensed.

It is intentionally **not** a router, prompt library, memory system, or secrets
vault: apps choose models, own prompts, store secrets, and decide policy.

> [!IMPORTANT]
> **Perplexity users: 0.8.0 changes the `perplexity` endpoint.** Perplexity ended
> Sonar Chat Completions support on 2026-09-27, so the `perplexity` profile now
> targets the Orchestrator API (`https://api.perplexity.ai/orchestrator/v1`),
> which takes catalog model IDs such as `perplexity/sonar` instead of `sonar`.
> **Before you update,** either switch your model IDs, or pin the old endpoint
> with `baseUrl: 'https://api.perplexity.ai'` on the connection. Details in
> [UPGRADING](./UPGRADING.md#075--080).

## What's new in 0.8.3

- **Speed levels.** `speed: 'flex' | 'standard' | 'fast' | 'ultrafast'` on any
  request, mapped to each provider's own tier. `result.serviceTier` reports the
  tier you actually got, and the `pricing` hook sees it too
  ([docs](docs/providers.md#speed)).
- **More request settings** on chat calls and agent runs: `verbosity`,
  `includeReasoning`, `topK`, `seed`, `frequencyPenalty`, `presencePenalty`,
  `logprobs`, `parallelToolCalls`, `endUserId` and `toolChoice: 'required'`. One
  a protocol cannot carry is reported, never dropped in silence
  ([support table](docs/providers.md#request-settings)).
- **Effort fixed on the newest models.** Claude Opus/Sonnet 5.6 and Fable/Mythos
  5.2 rejected `reasoningEffort` and `temperature` requests from earlier
  versions. Gemini 4 now gets its `xhigh` level.
- **Eight new profiles:** `nebius`, `baseten`, `novita`, `siliconflow`,
  `digitalocean`, `byteplus`, `xiaomi` and `stepfun`.

## What's new in 0.8.2

- Set a [trusted transport per connection](docs/recipes.md#env-based-connection-setup) for local servers or signed requests.
- [Discover models](docs/providers.md#model-discovery) with cancellation, paged Anthropic and Gemini catalogs, and optional Ollama running status.
- Apply a [model call budget](docs/agent-loop.md) and cancel pending tool approvals. A result-only consumer can now await `runAgent(options).result`.
- Review the [upgrade checks](UPGRADING.md) for credential selection, tool execution and usage accounting before switching versions.

## What's new in 0.8.0

- **Perplexity endpoint change** — see the notice above.
- **Prompt caching** — `promptCache: { key, retention }` on any request, mapped
  to Anthropic automatic caching and OpenAI-family cache keys/retention;
  `usage.cachedInputTokens` / `cacheWriteTokens` everywhere the provider reports
  them ([docs](docs/reliability.md#prompt-caching)).
- **Rate-limit headers** — IETF `RateLimit`/`RateLimit-Policy` plus OpenAI- and
  Anthropic-style headers are parsed onto `result.rateLimit`, `error.rateLimit`
  and telemetry, and drive 429 backoff ([docs](docs/reliability.md#rate-limit-headers)).
- **Standard JSON Schema** — `chatParsed` and `defineTool({ input })` take a
  Zod 4.2+/Valibot schema and derive the provider schema from it
  ([docs](docs/agent-loop.md#argument-validation)).
- **Open Responses** — an `open-responses` profile for any server implementing
  the spec; typed `response.failed` errors and extension events
  ([docs](docs/providers.md#open-responses)).
- **Hosted MCP connectors** — `mcpServers` lets Anthropic and Responses
  providers call remote MCP servers, with tokens from your `KeySource` and a
  `checkMcpServer` policy hook ([docs](docs/security.md#provider-hosted-mcp-servers)).
- **`usage.inputTokens` now always includes cached prompt tokens.** Anthropic
  and Bedrock Converse used to report only the uncached remainder; check any
  pricing hook that bills cache tokens separately ([UPGRADING](./UPGRADING.md#075--080)).
- New `meta` (Meta Model API / Muse) and `vercel` (Vercel AI Gateway) profiles;
  `moonshot`, `deepseek`, `together`, `fireworks`, `groq` and `minimax` profiles
  refreshed against current provider docs ([provider notes](docs/providers.md#provider-notes-checked-against-official-docs-2026-11-10)).
- `ContentPart` gains `audio`, `video` and `file` (PDF) parts plus `url`
  sources; generated images/audio come back on `ChatResult.media`
  ([multimodal](docs/providers.md#multimodal-input-and-media-output)).
- `reasoningEffort` adds `xhigh` and `max`; Gemini 3 uses `thinkingLevel` and
  replays thought signatures in tool loops.

## Provider and cloud expansion

Version 0.7.5 adds eight hosted/runtime profiles, Bedrock, Vertex and Azure v1;
explicit Responses and Converse protocols; and optional cloud request signing.
See [cloud setup and verification limits](docs/cloud-providers.md),
[consumer rollout](docs/consumer-rollout.md), and the proposed
[optional operations plan](docs/plans/optional-operations.md).

## Quick start

Requires Node `^20.19.0` or `>=22.12.0` ([why](./docs/distribution.md#requirements)).

```bash
npm install @jxburros/ai-nugget
```

For a source checkout or vendored build, see [distribution paths](docs/distribution.md#distribution-paths).

```ts
import { AIHandler, envKeySource } from '@jxburros/ai-nugget';

const handler = new AIHandler({ keySource: envKeySource() });

const conn = { id: 'main', provider: 'openai', keyRef: { kind: 'env', name: 'OPENAI_API_KEY' } };
const req = { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hello!' }] };

// Non-streaming
const result = await handler.chat(conn, req);
console.log(result.text, result.usage, result.finishReason);

// Streaming (Node route handlers, React, Web Workers — same code)
for await (const event of handler.stream(conn, req)) {
  if (event.type === 'delta') process.stdout.write(event.text);
  if (event.type === 'done') console.log('\n', event.result.usage);
  if (event.type === 'error') console.error(event.error.kind, event.error.message);
}
```

No key? Point at a local model instead — same code, no `keyRef`:

```ts
const conn = { id: 'local', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434' };
```

CommonJS works too: `const { AIHandler } = require('@jxburros/ai-nugget')`. TypeScript
finds the root and `/agent` types under `node10` (classic `module: commonjs`)
and `bundler` resolution, and under `node16`/`nodenext` from ESM files.

For a running server, copy a starter from
[`examples/integrations/`](./examples/integrations/) — Express, Next.js,
Cloudflare Workers, or local Ollama.

## Two things to configure before production

Both are seams the library leaves open on purpose, and both are easy to miss:

1. **Never take `provider` or `baseUrl` from client input.** They decide where
   your resolved API key gets sent. Keep connections on a server-side allowlist
   and let clients pick an id. → [security.md](./docs/security.md#ssrf-caller-controlled-baseurl)
2. **Configure a `GovernancePolicy`.** With none, every provider and model is
   allowed; the handler logs a startup notice so this is visible at runtime.
   → [security.md](./docs/security.md#governance-is-neutral-by-default)

```ts
new AIHandler({
  keySource: envKeySource(),
  policy: allowlistPolicy({ openai: ['gpt-4o', 'gpt-4o-mini'], ollama: ['*'] }),
});
```

## Documentation

| Doc | Covers |
|---|---|
| [providers.md](./docs/providers.md) | The provider profiles, which are **live-verified vs mock-verified vs config-only**, capabilities, JSON-mode/tools limits, `openai-compat`, model discovery |
| [reliability.md](./docs/reliability.md) | `timeoutMs` vs `idleTimeoutMs`, why retries stop after output is emitted, double-billing and idempotency, why limits are per-instance |
| [security.md](./docs/security.md) | Key handling, redaction coverage, SSRF, opt-in injection defenses, the secure-tool recipe |
| [agent-loop.md](./docs/agent-loop.md) | `runAgent`, tool modes, budgets and what happens mid-step, the approval gate |
| [recipes.md](./docs/recipes.md) | Env-based connections, JSON output + validation, the error-handling matrix, telemetry |
| [integrations.md](./docs/integrations.md) | The host matrix CI runs (Node, Next.js, Workers, local runtime, packaging) |
| [distribution.md](./docs/distribution.md) | Commands, live smoke tests, CI workflows, npm/GitHub Packages/vendored `nugget/`, bundler notes |
| [design.md](./design.md) | The full contract |
| [state-of-the-nugget.md](./docs/state-of-the-nugget.md) | Current health snapshot: architecture, safety and reliability posture, coverage gaps, what's next |
| [UPGRADING.md](./UPGRADING.md) | Version-by-version changes |

## What's in the box

- **Core** — message-based contracts (`types.ts`), typed `AIError` + `classify()`
  with wire-boundary redaction, timeout/idle-timeout/abort merging and SSE/NDJSON
  readers (`transport.ts`), defensive JSON extraction with schema guards
  (`json.ts`), token estimation with an explicit `estimated` flag.
- **Adapters** — six engines (`openaiChat`, `responses`, `converse`, `anthropic`, `google`, `ollama`)
  with streaming, native tool-calling, JSON modes, `finishReason` mapping,
  buffered-`stream:true` fallback, reasoning-token channel, first-token latency,
  usage normalization, and truncation detection (`stream_anomaly`). Provider
  differences live in a data-driven profile table, not in copies of the SSE loop.
- **Pipeline (`AIHandler`)** — `chat`, `stream`, `chatParsed`, `embed`,
  `listModels`, `testConnection`, `prewarm`. Every call — success, failure, or
  abandoned stream — produces exactly one redacted `CallRecord`. Retries are
  jittered and honor `Retry-After`; telemetry or `afterCall` failures never
  re-run a completed provider call.
- **Seams** — `KeySource` (env/literal/memory/chain + ref parsing), `Redactor`,
  neutral `GovernancePolicy` (`blocklistPolicy`/`allowlistPolicy`/`composePolicies`),
  `TelemetrySink`, and an optional `pricing` hook. `providerOptions` passes
  provider-native fields through without waiting for a library release;
  `reasoningEffort` and `speed` are one word each for "how hard should the model
  think" and "how fast should it be served", mapped per provider
  ([docs](./docs/providers.md#request-settings)).
- **Agent layer** (`@jxburros/ai-nugget/agent`) — `defineTool`, `runAgent()`
  model↔tool loop over the full pipeline, streamed `AgentEvent`s, budgets with
  honest `stopReason`s, an `ApprovalGate` for side-effecting tools, and
  `native`/`promptJson`/`auto` tool modes.

## Anthropic compatibility

Claude 5 and Opus 4.7+ requests omit unsupported sampling parameters.
Modern Claude JSON schemas use `output_config.format`; requests without a schema
use a JSON instruction and emit `json_mode_downgraded`. Older models retain the
forced-tool fallback. Explicit forced-tool choices on models that reject them
fail with `invalid_request` rather than silently changing the choice.

Anthropic results include opaque `providerState`. Custom tool loops must copy it
onto the corresponding assistant `ChatMessage`; `runAgent` does this automatically.
Keep it unchanged and private: it contains signed thinking blocks needed for replay,
not display or telemetry data. Replay is limited to the same provider and model.
See [provider details](./docs/providers.md#anthropic-compatibility).

## What's changed in 0.7.x

### 0.7.4

**Release-pipeline fix.** Package contents are identical to 0.7.3; the release
workflow moves to a toolkit pin that can create the GitHub release.

### 0.7.3

**Release-pipeline fix.** Package contents are identical to 0.7.2; 0.7.3 exists
because the 0.7.1 and 0.7.2 Release runs failed before publishing (see the
[changelog](./CHANGELOG.md)).

### 0.7.2

**`/agent` types under classic `node10` resolution.** A `typesVersions` entry
lets TypeScript projects on `module: commonjs` (default `node10` resolution)
resolve `@jxburros/ai-nugget/agent`. Otherwise documentation only — notably the
[JX Runtime guidance](./docs/providers.md#pointing-at-a-jx-runtime-server) for
JX 1.5, including the `stream_options` opt-in for real streamed token counts.
No runtime behavior changed.

### 0.7.1

**Anthropic correctness for modern Claude models.** Unsupported sampling
parameters are omitted, JSON schemas use native structured output, and signed
thinking is preserved for tool-loop replay through the new opaque
`providerState` on results (`runAgent` copies it for you; custom tool loops must
copy it onto the assistant message). SSE API errors become typed failures.
Details in [Anthropic compatibility](#anthropic-compatibility),
[UPGRADING.md](./UPGRADING.md#070--071), and the [changelog](./CHANGELOG.md).

### 0.7.0

**0.7.0 is backward-compatible for ordinary consumers** — the first two changes are additive; the third changes what `delta` carries for reasoning models (see UPGRADING). Full detail in the
[changelog](./CHANGELOG.md) and [UPGRADING.md](./UPGRADING.md#06x--070).

- **`ChatRequest.reasoningEffort`** (`none` / `minimal` / `low` / `medium` /
  `high`) — one vocabulary for reasoning effort, mapped onto OpenAI
  `reasoning_effort`, Anthropic `thinking`, Google `thinkingConfig`, and Ollama
  `think`; forwarded by the agent loop via `AgentOptions.reasoningEffort`.
  Never sent unless you set it. See [Reasoning effort](./docs/providers.md#reasoning-effort).
- **OpenAI reasoning models can call tools again.** `/chat/completions` refuses
  function tools unless `reasoning_effort` is `'none'`; the `openaiChat` engine
  now retries that one request with it set and emits a
  `reasoning_effort_disabled_for_tools` context event so the change is visible.
  Learned from AI Server Studio's Build 3 shakedown, where every tool-using
  turn on `gpt-5.x`/`gpt-6` 400'd.
- **Inline `<think>` reasoning never reaches `delta` or `result.text`.** The
  handler strips it on every engine and emits it as `reasoning` events
  (`stripInlineReasoning: false` opts out). Ported from the stripper AI Server
  Studio had to run at every call site. See [Inline reasoning](./docs/providers.md#inline-reasoning-is-stripped-at-the-seam).

## What's changed since 0.5.0

**0.6.0 is backward-compatible** — every change below is additive. The one thing
to check is the new `not_found` error kind if you `switch` exhaustively over
`AIErrorKind`; see [UPGRADING.md](./UPGRADING.md#05x--060). Full detail lives in
the [changelog](./CHANGELOG.md).

- **Security & correctness** — `beforeCall` hooks now receive a scrubbed
  connection (masked literal `keyRef` and auth headers, safe to log);
  `classify()` redacts provider response excerpts at the wire boundary so an
  `AIError` can never carry an unredacted secret; label-anchored redaction
  covers unprefixed secrets (Azure `api-key`, AWS keys, `client_secret`, session
  tokens); a new `not_found` error kind distinguishes 404/410 from a malformed
  request; and Ollama tool-call arguments coerce through the shared parser so a
  llama.cpp-style backend sending JSON-as-string no longer fails.
- **Observability** — `stream_anomaly` detection now fires on all four engines
  (not just `openaiChat`); Google and Anthropic emit `json_mode_downgraded` when
  a JSON mode is dropped for tools; `AIHandler` logs a startup notice when no
  `GovernancePolicy` is configured; and OpenAI requests carry a stable
  `Idempotency-Key` across retries to mitigate double-billing.
- **Providers & types** — `openai-compat` is now `keyOptional`, matching the
  other local-runtime profiles, so keyless servers (including JX Runtime) work
  without a `keyRef`; `Connection.provider` is typed `KnownProvider | (string &
  {})` for autocomplete and typo-catching with the escape hatch still open.
- **Docs & examples** — `README.md` was trimmed to a front door with reference
  material moved under [`docs/`](./docs/) (`providers`, `reliability`,
  `security`, `agent-loop`, `recipes`, `integrations`, `distribution`), and
  [`examples/integrations/`](./examples/integrations/) added five CI-verified
  starters (Express, Next.js, Cloudflare Workers, local Ollama, ESM/CJS
  packaging check).

## Contributing

`AGENTS.md` is the always-on baseline — invariants, required reading, and the
[admission test](./AGENTS.md#feature-admission-test) a new feature has to pass.
`.claude/skills/` holds task-specific guides (`use-ai-nugget`,
`build-agent-loop`, `add-provider`, `develop-nugget`) that Claude Code loads
automatically and any agent or human can read as plain Markdown.

```bash
npm test              # Node contract suite
npm run test:browser  # same suite in headless Chromium (isomorphism)
npm run build && npm run build:nugget
```

Full command list and CI layout: [distribution.md](./docs/distribution.md).

## Examples

`examples/` has runnable scripts (local Ollama, llama.cpp, `promptJson` vs
native tools, approval gates, telemetry, a model picker), a small chat demo
(`npm run demo:steel-chat`), three mini-apps consuming the published package,
and the CI-verified [integration starters](./examples/integrations/). See
`examples/README.md`.

## Non-goals

Not a full agent framework (no planning/memory/RAG/multi-agent), not a
router/recommender (apps choose models), not a secrets vault (`KeySource` is a
seam), and not a UI. The governance seam ships neutral: it is where an app *can*
enforce rules, not a place the library imposes its own.

<!-- GitHub Pages deployment is configured in .github/workflows/pages.yml. -->

---

## Project Stewardship

This project is developed by **Jeffrey** through **JX Holdings, LLC**. GitHub: [`jxburros`](https://github.com/jxburros).

## Unified release procedure

`release.json` is the authoritative release manifest. Keep configured embedded versions synchronized and advance affected apps (patch by default) before merging changes into main. The first adoption establishes a baseline; later PRs must pass **Release version validation**.

Use **Actions → Release → Run workflow** from **main**, choose stable or preview, and leave **dry_run** enabled first. Only apps ahead of their published version in their own namespace are selected. Build/test/sign all required packages before publishing. Tag pushes and merges no longer publish migrated apps automatically. After inspecting the dry run, dispatch with dry_run disabled and satisfy configured approvals. Published versions are never overwritten; use a new version for a correction.

See [.release/README.md](.release/README.md) for this repository's inventory, credentials, compatibility, and validation limits. Shared implementation: [JX Holdings release infrastructure](https://github.com/JX-Holdings-LLC/release-infrastructure).
