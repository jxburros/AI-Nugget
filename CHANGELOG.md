# Changelog

All notable changes to AI Nugget are recorded here. This project follows the
phased build in `docs/archive/development-plan.md`; entries note which phase they advance.

<!-- markdownlint-disable MD024 -->
<!-- Historical entries can share a date and author. -->

## 2026-12-31 - Claude — 0.8.4

### Changed

- Rewrote `README.md` against the current source and kept only 0.8.x version
  notes. The previous README is archived at `docs/archive/2026-12-31-readme.md`.
- The quick start now type-checks under `strict`; the old untyped `conn` and
  `req` constants did not. `allowlistPolicy` entries are described as prefixes.
- Corrected outdated wording in current docs: how releases are published, the CI
  workflow table, live-matrix setup, "new in this release" phrasing, and pointers
  to README sections that now live under `docs/`.
- Paused the weekly live provider matrix; it can still be run manually.
- Advanced the version because release validation requires it for every change
  to `main`. No library code changed.

### Not completed

- None.

### Notes

- Validation: lint, build and `build:nugget` passed; 485 offline tests passed in
  Node 22 and in Chromium; Steel Chat verification passed. README links, anchors and
  provider names were checked, and its snippets were type-checked and run against
  mocked responses. Six live tests stayed gated.

## 2026-12-31 - Claude — 0.8.3

### Changed

- `ChatRequest.speed` (`flex`/`standard`/`fast`/`ultrafast`) maps to each
  provider's tier through a new `speeds` profile quirk (openai, azure, openrouter,
  vercel, groq, mistral, cerebras, fireworks, deepinfra, meta, perplexity,
  bedrock, nebius) and natively on Anthropic, Gemini and Converse. The served tier
  is reported on `ChatResult.serviceTier`, `CallRecord.serviceTier` and to `pricing`.
- New `ModelSettings` interface shared by `ChatRequest` and `AgentOptions`, adding
  `topK`, `seed`, `frequencyPenalty`, `presencePenalty`, `verbosity`,
  `includeReasoning`, `parallelToolCalls`, `logprobs` (returned on
  `ChatResult.logprobs`) and `endUserId`. `toolChoice` accepts `'required'`.
- A setting the protocol has no field for emits `setting_unsupported`. This now
  also covers `temperature`/`topP` on modern Claude and tool choice on Ollama,
  which were dropped without notice.
- Fixed `reasoningEffort` and sampling parameters on Claude Opus/Sonnet 5.6 and
  Fable/Mythos 5.2, which were sent the rejected legacy format. Modern Claude is
  now matched by generation rather than a fixed list.
- Gemini 4 effort levels (`xhigh`; no `minimal`), including the unnumbered
  `gemini-helium`; graded `think` for `gpt-oss` on Ollama.
- Responses merges `providerOptions.reasoning`/`text` with the portable settings.
- The redactor's vendor-prefix coverage now includes any three-letter `?ai-` key
  prefix.
- Updated two lint-only development dependencies flagged by OSV
  (GHSA-69rp-mmxg-f33g, GHSA-p9q2-3w37-w9wr).
- Added `nebius`, `baseten`, `novita`, `siliconflow`, `digitalocean`, `byteplus`,
  `xiaomi` and `stepfun` profiles, checked against official docs 2026-12-31.

### Not completed

- Live provider calls: no credentials available. All new profiles, tiers and
  settings are mock-verified only.
- Vertex tier selection uses a request header and is left to `Connection.headers`.
- BytePlus `encrypted_content` is not replayed from streamed responses.

### Notes

- Feature Admission Test: the settings pass. They concern how a call is made,
  tier spellings and beta headers are easy to get wrong per app, a refused or
  downgraded tier must be visible, and they are optional fields plus quirks.
- Validation: lint, build and `build:nugget` passed; 485 offline tests passed in
  Node 22 and in Chromium; Steel Chat verification passed. Six live tests stayed gated.

## 2026-12-21 - Codex — 0.8.2

### Changed

- Added connection-specific transport, strict environment configuration, abortable model catalogs and optional Ollama loaded status.
- Hardened credential handling, MCP and model policy checks, streaming, embeddings, tool execution and agent cancellation.
- Preserved request and model identifiers, opaque continuation state, reasoning usage and tool results across providers.
- Updated integration starters, demo validation, dependency locks, CI and upgrade guidance. See the [audit](docs/studio-audit.md).

### Not completed

- Six live checks remained gated. No paid calls, live local inference, Studio migration or publication. See the [capability review](docs/capability-review.md) for deferred protocols.

### Notes

- Lint, typecheck, build and vendorable build passed. Each of Node 20, 22, 24 and Chromium passed 402 offline tests. All eight standalone example packages passed verification and npm audit.

## 0.8.1 — 2026-12-20

Document provider compatibility checks and refresh development dependencies flagged by OSV.

## 2026-11-10 - Claude — 0.8.0

### Changed

- **Perplexity (breaking):** the profile now defaults to the Orchestrator API
  (`https://api.perplexity.ai/orchestrator/v1`) with stream usage, strict
  `json_schema`, `max_completion_tokens` and reasoning replay, because Sonar
  Chat Completions support ended 2026-09-27. Notice in README, UPGRADING and
  the release notes; `baseUrl: 'https://api.perplexity.ai'` restores the old URL.
- `ChatRequest.promptCache` (`key`, `retention`) maps to Anthropic automatic
  `cache_control` and OpenAI-family `prompt_cache_key` /
  `prompt_cache_retention` / `prompt_cache_options` (new `promptCache` quirk:
  openai, azure-openai-v1, meta); other engines emit `prompt_cache_unsupported`.
- `Usage.cachedInputTokens` / `cacheWriteTokens` from every engine that reports
  them; Anthropic and Converse `inputTokens` now include cached tokens.
- Rate-limit headers (IETF `RateLimit`/`RateLimit-Policy`, `x-ratelimit-*`,
  `anthropic-ratelimit-*`, `retry-after-ms`) parsed by `parseRateLimitHeaders`
  onto `ChatResult.rateLimit`, `AIError.rateLimit` and `CallRecord.rateLimit`;
  a 429 without `Retry-After` waits for the exhausted window's reset.
- Standard JSON Schema: `standardJsonSchema()`, `chatParsed` derives its
  provider schema from the validator, `defineTool({ input })` derives
  `parameters` and validates arguments with the schema itself.
- Open Responses: `open-responses` profile (Responses protocol by default via
  the new `defaultProtocol` profile field); `response.failed` error types map
  to typed kinds; `slug:name` extension events surface as `provider_event`;
  `response.reasoning_text.delta` streams as reasoning.
- Provider-hosted MCP: `ChatRequest.mcpServers` (and `AgentOptions`) for the
  Anthropic MCP connector (beta header added automatically) and Responses
  `mcp` tools; tokens resolve through `KeySource` and are redacted;
  `GovernancePolicy.checkMcpServer` and `mcpServerAllowlistPolicy`; `https`
  required; other engines fail with `invalid_request`.
- Chat Completions/Responses send only tool `name`/`description`/`parameters`.
- Added `meta` (Meta Model API: Muse Spark/Wonder, `https://api.meta.ai/v1`) and
  `vercel` (Vercel AI Gateway) profiles.
- Refreshed profiles against official docs: `moonshot` (max_completion_tokens,
  json_schema, stream usage, `reasoning_content` replay), `deepseek`/`fireworks`/
  `together` (reasoning replay; Together host `api.together.ai`), `groq` and
  `minimax` (`max_completion_tokens`, MiniMax stream usage). Documented the
  Perplexity Sonar Chat Completions end-of-support and its replacements.
- `ContentPart` adds `audio`, `video` and `file` parts, `dataBase64`, `url` and
  `filename`, mapped per engine; unsupported parts fail as `invalid_request`
  instead of being dropped.
- `ChatResult.media` and `context`/`media` stream events surface in-band
  generated images/audio (Gemini, OpenRouter-style images, chat audio,
  Responses image generation).
- `ReasoningEffort` adds `xhigh` and `max`. Gemini 3+ maps effort to
  `thinkingLevel`; Google results carry `providerState` so thought signatures
  are replayed, with Google's skip sentinel for stateless Gemini 3 history.
- Reasoning replay echoes the field it arrived in (`reasoning` or `reasoning_content`).

### Not completed

- Live provider calls: no credentials available; all new and changed profiles
  are mock-verified only.
- OpenRouter/Vercel `reasoning_details` replay is not implemented.
- MCP approval round-trips (`mcp_approval_request` → `mcp_approval_response`)
  are surfaced as `provider_output` events but not modeled; use
  `requireApproval: 'never'` or handle them in the app.
- Open Responses WebSocket transport and `/responses/compact` are not implemented.

### Notes

- Validation: `npm test` (324 passed), `npm run test:browser` (324 passed),
  `npm run lint`, `npm run typecheck`, `npm run build`, `npm run build:nugget`.
- Version 0.7.5 → 0.8.0 (minor, not patch: the Perplexity default endpoint and
  the `inputTokens` definition change observable behavior).

## 2026-10-27 - Codex — 0.7.5

### Changed

- Added eleven profiles: MiniMax, Z.AI, DashScope, Hugging Face, DeepInfra,
  SambaNova, NVIDIA NIM, Cloudflare, Bedrock, Vertex and Azure OpenAI v1.
- Added explicit Responses and native Converse/ConverseStream protocols,
  cloud endpoint coordinates, KeySource request signing and injectable transport.
  New compatible profiles preserve assistant reasoning/tool state for replay.
- Added handler-level cloud/protocol tests and executable QAI-ality levels 1–13;
  tightened live tool-loop assertions and added a configurable manual smoke job.
- Documented actual verification coverage, cloud authentication, consumer rollout,
  and the proposed optional media/document/retrieval operations plan.

### Not completed

- Paid live-provider tests: no configured provider credentials. Publishing and
  production releases are separate from these reviewable changes.
- Optional operations (audit item 13) are planned, not implemented.

### Notes

- Validation: Node and Chromium contract suites, typecheck, lint, build and
  generated nugget checks; npm audit reports zero vulnerabilities on 2026-10-27.
- Existing issue #91's vulnerability count was not reproduced; #89 is addressed
  by `.ai/qa.yaml`. No issue decisions or labels were changed automatically.

## 2026-10-25 - Claude — 0.7.4

Release-pipeline fix; no source or package-content change from 0.7.3.

### Changed

- `.github/workflows/publish.yml`, `.github/workflows/release-validation.yml`
  and `.release/README.md`: release-infrastructure pin `181636b` → `d7f42f9`.
  The 0.7.3 Release run published to npm and GitHub Packages, then its final
  `publish` job failed at `gh api repos/jxburros/AI-Nugget/releases/tags/v0.7.3`
  (HTTP 404): `181636b` looks up a just-created draft by tag, which GitHub does
  not resolve for drafts. `d7f42f9` finds drafts in the release list and waits
  for a new draft to appear there. The reusable workflow inputs are unchanged.
- Version 0.7.4 (release.json, package.json, package-lock.json,
  nugget/VERSION.txt, README, UPGRADING, release notes).

### Not completed

- 0.7.3 is on npm and has a `v0.7.3` tag but no GitHub release; this change
  does not backfill it.

### Notes

- Validation: `release.mjs validate` from the `d7f42f9` toolkit passes against
  `origin/main`; `build:nugget` regenerated only `nugget/VERSION.txt`.

## 2026-10-25 - Claude — 0.7.3

Release-pipeline fix; no source or package-content change from 0.7.2.

### Changed

- `.github/workflows/publish.yml`: both publish jobs (npm and GitHub Packages)
  now pass the tarball as `./package-output/<name>.tgz`. The bare
  `package-output/<name>.tgz` made npm 11 treat it as GitHub `owner/repo`
  shorthand (`git ls-remote ssh://git@github.com/package-output/...`), which
  failed both publish jobs of the 0.7.1 and 0.7.2 Release runs.
- Version 0.7.3 (release.json, package.json, package-lock.json,
  nugget/VERSION.txt, README, UPGRADING, release notes).

### Not completed

- None.

### Notes

- Validation: reproduced the failure locally with npm 11.19.0
  (`npm publish package-output/x.tgz --dry-run` → the same `git ls-remote`
  error) and confirmed `./package-output/x.tgz` dry-runs a publish of the
  package; `build:nugget` regenerated only `nugget/VERSION.txt`.

## 2026-10-25 - Claude — 0.7.2

Follow-up to a cross-repo sync audit (AI Nugget ↔ JX Runtime ↔ AI Server
Studio). Patch release on top of 0.7.1; neither 0.7.1 nor 0.7.2 is published to
npm yet (registry `latest` is 0.7.0).

### Changed

- **`typesVersions` in `package.json`** maps `@jxburros/ai-nugget/agent` to
  `dist/agent/index.d.ts`, so TypeScript consumers on classic `node10`
  resolution (the default for `module: commonjs`, e.g. AI Server Studio's
  backend) can resolve the `/agent` types; `exports` is invisible there. The
  `module-resolution` integration starter now type-checks root and `/agent`
  imports under `node10`, `node16` (ESM) and `bundler` (it fails without the
  mapping).
- **`docs/providers.md` JX Runtime section** updated for JX 1.5: error bodies
  are `{ error: { code, message, type, correlationId, details } }` (the old
  "no `type` field" claim was wrong); browser callers on an allow-listed CORS
  origin must send a key even in `auth.mode: 'auto'`; streamed usage can be made
  real with `providerOptions: { stream_options: { include_usage: true } }`; JX's
  `/v1/models` `capabilities` object is not mapped onto `ModelInfo`. The example
  used a nonexistent `connect()` helper and now builds a plain `Connection`.
- New engine test: `openai-compat` sends `stream_options` from `providerOptions`
  and reports the server's usage frame as `estimated: false`.
- **Version 0.7.2**: `release.json`, `package.json`, `package-lock.json`,
  `.release/notes/ai-nugget/0.7.2.md`, README header, `UPGRADING.md`, and the
  regenerated `nugget/VERSION.txt`. Patch, not minor: no provider profile or
  runtime behavior was added.
- Stale docs: friction-report links in `UPGRADING.md` and the archived persona
  review; README version section restructured as "What's changed in 0.7.x"
  (0.7.1 + 0.7.0) plus a note that npm `latest` is still 0.7.0;
  `docs/state-of-the-nugget.md` 0.6.0-release item marked done; `design.md`
  now describes Studio's actual adoption (local chat and discovery go through
  Studio's own runtime layer, the handler serves cloud chat and agent/background
  work).

### Not completed

- No dedicated `jx-runtime` provider profile. It fails the Feature Admission
  Test's second criterion: without it streamed usage is honestly marked
  `estimated: true` (nothing leaks, hangs, fakes success, or drops output), and
  the one-line `providerOptions` opt-in already covers it on an existing seam.
- No registry publication or Release workflow run.
- Pre-existing, not addressed: a CommonJS file under `node16`/`nodenext`
  resolution gets TS1479 on `import` from this package, because the `types`
  condition points at ESM declarations for `require` too.

### Notes

- Validation: `npm run typecheck`, `npm run lint`, `npm test` (229 passed, 6
  live tests skipped), `npm run test:browser` (229 passed, headless Chromium),
  `npm run build` and `npm run build:nugget` (no `dist/`/`nugget/` drift), and
  `examples/integrations/module-resolution` `npm run verify` all passed.

## 2026-10-24 - Codex — 0.7.1

### Changed

- Correct modern Claude sampling, adaptive reasoning effort, native JSON schema output and unsupported forced-tool choices.
- Preserve complete ordered Anthropic content in opaque providerState and replay it within native agent tool loops, including thinking signatures and redacted thinking.
- Classify SSE API errors as typed failures; stop retries after reasoning output and normalize refusals to content_filter.
- Regenerate ESM, CommonJS and vendorable distributions; synchronize release version 0.7.1 and migration/provider documentation.

### Not completed

- Live Anthropic requests and registry publication were not performed.

### Notes

- Validation: 228 Node and 228 Chromium contract tests passed; build, build:nugget and lint passed. Six credential-gated live tests skipped.

## 2026-09-08 - Codex

### Changed

- Added the official AI Nugget logo at `assets/ai-nugget-logo.png` and display it in the README.

### Not completed

- Automated tests not run; this change only adds a static image asset and documentation markup.

### Notes

- Validation: verified the PNG dimensions (1254 × 1254) and transparent alpha background.

## 2026-09-05 - Claude — 0.7.0

Both changes come out of AI Server Studio's 2026-09-05 "Build 3 shakedown",
where every tool-using turn on an OpenAI reasoning model (`gpt-5.6-sol`,
`gpt-6-astra`) failed with HTTP 400 and the owner asked for a first-class way to
choose effort in both the nugget and the app.

### Changed

- **`ChatRequest.reasoningEffort`** — new optional field
  (`'none' | 'minimal' | 'low' | 'medium' | 'high'`, exported as
  `ReasoningEffort`) mapped per engine: OpenAI `reasoning_effort`; Anthropic
  `thinking` (`disabled` for `none`, else `enabled` with `budget_tokens` from
  the new `REASONING_BUDGET_TOKENS` tiers, `max_tokens` raised to fit and
  `temperature`/`top_p` dropped as Anthropic requires); Google
  `generationConfig.thinkingConfig.thinkingBudget`; Ollama `think`. Never sent
  unless set. `providerOptions` still wins on collision. `AgentOptions.reasoningEffort`
  forwards it to every agent turn.
- **OpenAI tools + reasoning refusal handled at the seam.** When
  `/chat/completions` answers a tool-carrying request with the "Function tools
  with reasoning_effort are not supported" 400, `openaiChat` retries that one
  request with `reasoning_effort: 'none'` and emits
  `{ type: 'context', kind: 'reasoning_effort_disabled_for_tools', data: { reason, requested } }`.
  Reactive by design (sending the parameter up front 400s on non-reasoning
  models); skipped when the effective effort is already `'none'`, when the
  request has no tools, or on any other 400. The retried request's own failure
  is surfaced as-is (no second retry). `shouldRetryWithoutReasoningEffort` is
  exported for tests.
- **Inline reasoning stripped at the seam** (`src/reasoning.ts`, on by
  default, `HandlerOptions.stripInlineReasoning: false` opts out). The handler
  runs a streaming state machine over every engine's `delta` events: `<think>`
  / `<thinking>` / `<reasoning>` / `<|begin_of_thought|>` blocks — including
  tags split across chunks, unterminated blocks, and a template-opened block
  whose only tag is the closing one — go to `{ type: 'reasoning' }` events and
  are removed from `ChatResult.text`. Exported: `createReasoningStripper`,
  `stripReasoningBlocks(Detailed)`, `containsReasoningBlock`. Ported from AI
  Server Studio's `services/reasoningFilter.ts`, which every one of its stream
  call sites had to run because the nugget did not.
- Docs: `docs/providers.md` "Inline reasoning" and "Reasoning effort"
  sections, README "What's changed since 0.6.0", `UPGRADING.md` 0.6.x → 0.7.0.
  Version bumped to 0.7.0 and `nugget/` regenerated.

### Not completed

- An OpenAI `/v1/responses` engine (reasoning *and* tools on the same request)
  — recorded as the long-term path in `docs/providers.md`; not built.

### Notes

- Validation: `npm run typecheck`, `npm run lint`, `npm test` (221 tests, 215
  pass + 6 env-gated live skips; new: `tests/reasoning-effort.test.ts`,
  `tests/reasoning.test.ts`, 5 cases in `tests/engine-openai.test.ts`),
  `npm run test:browser` (headless Chromium, same suite), `npm run build`,
  `npm run build:nugget`. Not exercised against a live provider here.

## 2026-08-10 - Claude — 0.6.0

Cuts a release for the backward-compatible changes accumulated since 0.5.0: the
open-issue backlog closure (#45–#73), the `openai-compat` `keyOptional` /
JX Runtime interop, and the docs restructure.

### Changed

- Bumped the package to `0.6.0` and regenerated `nugget/VERSION.txt`. The
  release is additive; the only migration note is the new `not_found`
  `AIErrorKind` member for exhaustive `switch` consumers (`UPGRADING.md`).
- `README.md` now carries a version line and a "What's changed since 0.5.0"
  section summarizing the security/correctness, observability, provider/type,
  and docs changes, linking to `CHANGELOG.md` and `UPGRADING.md` for detail.
- Renamed the `UPGRADING.md` migration heading from `0.5.x → next` to
  `0.5.x → 0.6.0`.

### Not completed

- None.

### Notes

- Validation: `npm run build` (tsc), `npm test` (194 passed, 6 skipped live),
  `npm run test:browser` (194 passed), and `npm run build:nugget` all pass. The
  regenerated `nugget/VERSION.txt` content hash is unchanged from 0.5.0 — only
  the version line moved — confirming no `src/`/`dist/` drift. This entry is a
  version/docs cut over already-landed work.

## 2026-08-10 - Claude

Closes the full open-issue backlog (#45–#73) from the product, persona, and
code reviews.

### Changed

#### Security / correctness

- `beforeCall` hooks no longer receive a plaintext key. `info.connection.keyRef`
  is masked for `{ kind: 'literal' }` refs, and `info.resolved` now also masks
  the derived auth headers (`authorization`, `x-api-key`, `x-goog-api-key`,
  `api-key`) in addition to dropping `apiKey`. Logging `info` for audit is now
  safe. (#56)
- `classify()` redacts the provider response excerpt at construction, at the
  wire boundary, so an `AIError` can never carry an unredacted secret regardless
  of which code path it propagates through. (#58)
- Added label-anchored redaction patterns for unprefixed secrets (Azure
  `api-key`, AWS secret access keys, `client_secret`, session tokens,
  passwords), matching on the preceding label so commit SHAs and hashes are not
  false-positived. Documented that exact-match `addSecret` remains the only
  guaranteed catch for a bare unlabeled secret. (#57)
- New `not_found` error kind for 404/410, so a wrong `baseUrl`/model or a
  misrouted edge is distinguishable from a malformed request body. Other 4xx
  fallthrough to `invalid_request` is now explicit and commented. (#67)
- Ollama tool-call `arguments` are coerced through the shared `parseArgs`, so a
  llama.cpp-style backend sending a JSON *string* no longer fails
  `validateToolArgs` with a misleading "expected object arguments". (#68)

#### Observability

- Stream-anomaly detection now exists on all four engines, not just
  `openaiChat`: a stream ending without its terminal marker (Anthropic
  `stop_reason`/`message_stop`, Google `finishReason`, Ollama `done`) emits
  `{ type: 'context', kind: 'stream_anomaly' }`. (#71)
- Google and Anthropic emit a `json_mode_downgraded` context event when a
  requested JSON mode is dropped because tools are also present, instead of
  silently returning unstructured text. (#70)
- `AIHandler` logs a one-line startup notice when no `GovernancePolicy` is
  configured. `allowAllPolicy()` remains the default; pass an explicit policy or
  `silencePolicyWarning: true` to opt out. (#52)
- Providers whose profile declares `supportsIdempotencyKey` (currently `openai`)
  receive an `Idempotency-Key` header holding the `callId`, stable across all
  retries of one logical call, mitigating double-billing when a connection drops
  after generation completes. A caller-supplied header is never overwritten. (#65)

#### Types and structure

- `Connection.provider` is typed `KnownProvider | (string & {})` — autocomplete
  and typo-catching for the 19 profiled providers, with the `openai-compat`
  escape hatch still open. (#60)
- Extracted the shared policy → key-resolution → `beforeCall` preamble into one
  `preflight()` used by `stream`, `embed`, and the probes; collapsed the
  four-times-repeated failure triple in `stream()` into `failStream()`. (#64)
- Moved `parseArgs` / `safeParse` / `randomId` (and the new `streamAnomaly`)
  into `adapters/engines/base.ts` and imported them across all four engines. (#63)
- Removed the never-called `requireResponse()` export from `base.ts`. (#69)

#### Tests

- `tests/redact-patterns.test.ts` — every pattern in `SECRET_PATTERNS` has a
  representative sample, plus end-to-end proof that a non-`sk-` secret is
  scrubbed from both a thrown error and a `CallRecord`, and that a literal
  `keyRef` never reaches a `beforeCall` hook. (#72, #56)
- `tests/transport.test.ts` grew from 3 tests to 19: total-timeout fire,
  idle-timeout fire, idle rearm on `bump()`, post-`done()` quiescence,
  `fetchJson` classification/`tolerantJson`/empty-body/timeout paths,
  `postResponse` classification and transport-error normalization, malformed
  NDJSON, and the no-`res.body` fallback. (#73)
- `tests/issue-fixes.test.ts` covers the 4xx mapping, Ollama argument coercion,
  anomaly parity across all four engines, the JSON-mode downgrade signal, the
  policy warning, and idempotency-key stability across retries.

#### Documentation

- `README.md` cut from 471 to ~140 lines: a 15-line quick start above the fold
  with the Node version requirement next to the install command, the two
  must-configure production items, and a table pointing at the reference docs.
  Nothing was dropped — reference material moved to `docs/`. (#45, #51, #62)
- New `docs/providers.md` with a **verification-status matrix** labeling every
  profile live-verified / live-verified-manual / mock-verified /
  configuration-only. (#46)
- New `docs/reliability.md`: `timeoutMs` vs `idleTimeoutMs`, why retries stop
  once output is emitted, the double-billing window and idempotency, the
  per-adapter timeout contract, and why limits are per-instance. (#53, #61, #65, #66)
- New `docs/security.md`: SSRF via caller-controlled `baseUrl`, opt-in and
  fail-open injection defenses, redaction coverage limits, and a three-step
  secure-tool recipe showing re-validation inside `execute()`. (#47, #59)
- New `docs/agent-loop.md` documenting exactly what happens to an in-flight tool
  call at each budget boundary (`maxSteps`, `deadlineMs`, `maxTokens`). (#54)
- New `docs/recipes.md`, `docs/distribution.md`, `docs/integrations.md`.
- `AGENTS.md` gained a four-point **Feature Admission Test**; `CLAUDE.md` points
  at it and at the new docs layout. (#48)
- The `add-provider` skill documents the adapter timeout contract, the shared
  `base.ts` helpers, and the requirement to file a new profile as
  mock-verified. (#66)

### Added

- `examples/integrations/` — five installable starters: Express, Next.js App
  Router, Cloudflare Workers, local Ollama, and an ESM/CJS packaging check. Each
  installs the nugget through its real `exports` map and ships a `verify` script;
  three run hermetically against a bundled mock provider. (#49)
- `.github/workflows/integrations.yml` runs all five on every push and PR, so
  packaging and host-runtime friction surfaces in CI rather than in a consumer's
  app. `wrangler deploy --dry-run` is now the real isomorphism proof: the workerd
  bundle fails on any Node built-in. (#50)

### Not completed

- None.

### Notes

- Validation: `npm run typecheck`, `npm test`, `npm run test:browser`,
  `npm run build`, `npm run build:nugget`, `npm run lint`, and all five
  integration starters' `verify` scripts were run locally and pass.
- `not_found` is an additive member of the `AIErrorKind` union. Exhaustive
  `switch` statements over `AIErrorKind` in consuming apps will need a branch;
  see `UPGRADING.md`.

## Unreleased

### Changed

- Added repo-specific QA instructions covering the required Node and browser
  contract suites, generated-artifact drift checks, security invariants, and
  honest skip conditions for optional live-provider checks.
- Marked the `openai-compat` profile `keyOptional`, matching the other local
  runtime profiles (`lmstudio`, `llamacpp`, `vllm`), since most servers reached
  through this escape hatch — including JX Runtime — don't require a key.
- Documented how to point `openai-compat` at a JX Runtime server (`baseUrl`,
  auth, error-shape compatibility, CORS caveat for browser callers) in
  README.md.

### Not completed

- None.

### Notes

- Validation: `npm run typecheck` and `npm test` both pass (129 passed, 6
  skipped).

## 2026-08-09 - Claude

### Changed

- Added `docs/reviews/2026-08-09-persona-review.md`: a hands-on review of
  0.5.0 read as an auditing engineer, then re-run through five developer
  personas (beginner, junior dev on a deadline, staff engineer evaluating
  adoption, solo founder on local models, agent/tools engineer), with a
  side-by-side comparison and a prioritized, non-breaking fix list.

### Not completed

- None.

### Notes

- Validation: docs-only change; `npm test`, `npm run build`, and
  `npm run lint` were run beforehand (against a clean `npm install`) to
  ground the review's claims and were not affected by this addition.

## 2026-08-09 - Claude — 0.5.0

Implements the AI Server Studio friction report's remediations. Numbers in
brackets are that report's suggestion numbers. All changes are additive and
backward-compatible; see `UPGRADING.md` for the consumer-facing summary.

### Changed

- **[4] `ChatRequest.providerOptions` / `EmbedRequest.providerOptions`** —
  provider-native passthrough merged into the request body (shallow top-level;
  one level deep into Ollama `options` and Google `generationConfig`). Ollama
  `num_ctx`/`keep_alive`, OpenAI `reasoning_effort`, Anthropic `thinking`,
  Google `safetySettings`, etc. are reachable without a release.
- **[16] `Connection.idleTimeoutMs`** — idle-stream timeout distinct from the
  total `timeoutMs`, rearmed per chunk in `withTimeout`/`streamTimeout` and
  bumped by every engine's stream loop.
- **[17] `reasoning` StreamEvent** — Anthropic `thinking_delta`, OpenAI
  `reasoning_content`/`reasoning`, Gemini `thought` parts, and Ollama `thinking`
  surface on their own channel instead of being dropped or mixed into `delta`.
- **[18] `listModels()` for Anthropic & Google** — real `GET /v1/models` and
  `GET /v1beta/models` (mapping `inputTokenLimit` → `contextWindow`) instead of `[]`.
- **[19]** Ollama `/api/show` probes now run with bounded concurrency.
- **[20]** New profiles: `cerebras`, `moonshot`, `cohere`, `perplexity`; Azure
  `api-version` is a profile default overridable via `providerOptions.apiVersion`.
- **[21]** `joinUrl` used in the `openai-compat` engine and `base.ts` (no
  accidental double slash).
- **[23] Embeddings** — `AIHandler.embed()` + `EmbedRequest`/`EmbedResult`,
  implemented for Ollama (`/api/embed`) and OpenAI-compatible (`/embeddings`)
  through the full governed pipeline; providers without support throw a typed
  `invalid_request`.
- **[15] `AIHandler.chatParsed()`** — Standard-Schema-validated JSON output with
  one automatic corrective retry (no schema library bundled).
- **[5]** Agent turns forward `temperature`/`maxTokens`/`topP`/`stopSequences`/
  `providerOptions`. **[6]** `AgentOptions.modelCapabilities` upgrades a capable
  local model to native tool-calling under `toolMode: 'auto'`. **[7]** promptJson
  directives are withheld from visible `delta`s and a `tool_mode` event is
  emitted. **[8]** tool parameter schemas are included in the promptJson prompt.
  **[9]** `undefined` tool results no longer crash a run. **[10]**
  `AgentResult.error`. **[11]** `{ ok: false }` tool returns surface as
  `isError`. **[12]** `AgentOptions.toolResult` (`maxChars`/`wrapUntrusted`).
  **[14]** `AgentOptions.approvalMode: 'all'`.
- **[3] `AIHandler.prewarm()`**; **[22]** `CallInfo.resolved` (key omitted) for
  `beforeCall`; **[24]** `HandlerOptions.pricing` → `CallRecord.costUsd`.
- **[1] Dual ESM + CommonJS build** (`tsconfig.cjs.json` → `dist/cjs`, `require`
  export condition). **[2]** `build:nugget` also vendors compiled `nugget/dist`.
  **[26]** version → 0.5.0 with `UPGRADING.md`.
- **[25]** Assistant messages carrying both content parts and tool calls keep
  their text/image parts on replay (Anthropic, Google); dead `role:'tool'`
  branches removed; `403 → non-retryable` documented; ESLint flat config
  (`npm run lint`) and Vitest coverage (`npm run test:coverage`) added; README
  refreshed (provider list, discovery note, stale test count removed).

### Not completed

- Consumer-side adoption in AI Server Studio — the dependency bump from
  `^0.3.1` to `^0.5.0`, and using `prewarm()`/`pricing` there — is deferred
  until 0.5.0 is published to the registry; bumping to an unpublished version
  would break the consumer's install. The library side of every suggestion is
  complete.
- **[25]** partial: example mini-app lockfiles / `npm ci` not added (the
  examples are separate packages), and MCP-style tool-name derivation is an
  app-side concern, not a library one.

### Notes

- Validation on Node 22.22.2: `npm test` (128 passed, 6 live-gated skips),
  `npm run test:browser` (128 passed — isomorphism, incl. the new embed/parsed/
  agent code), `npm run build` (ESM + CJS; `require('@jxburros/ai-nugget')`
  verified), `npm run build:nugget` (regenerated, includes `dist`),
  `npm run lint` (clean). `dist/` and `nugget/` regenerated and committed.

## 2026-08-09 - Claude

### Changed

- Added `docs/reviews/2026-08-09-ai-server-studio-friction-report.md` — a
  production friction report drawn from the AI Server Studio consumer. It
  catalogues 24 evidence-backed frictions (file/line + dates, cross-checked
  against `src/` at 0.4.1) and proposes 26 numbered, independently-pickable
  remediations. Documents the root-cause chain (no provider-options passthrough
  → local `fetch` bypass → in-repo agent loop → lost telemetry/blocklist) and
  the widest gap (no `embed()` support, so the consumer's entire RAG path
  bypasses the handler). No source changes in this entry (report only).

### Not completed

- None (report only; the findings themselves are documented, not fixed).

### Notes

- Validation: documentation-only change; no test updates required per CLAUDE.md
  (transport/parsing/retries/policy/redaction/agent-loop behavior unchanged).
  A companion visual report with identical suggestion numbers was produced as a
  shareable artifact.

## 2026-07-10 - Claude

### Changed

- README: documented that `openai-compat`, `lmstudio`, `llamacpp`, and `vllm`
  have no `urlTemplate` and fall back to `POST {baseUrl}/chat/completions`.
  Previously only discoverable by reading `adapters/profiles.ts` +
  `adapters/engines/openaiChat.ts`; came up building a local mock provider for
  a downstream app (`Test-App`/Nugget Bench).
- `build-agent-loop` skill: added a "`promptJson` wire contract" section
  documenting the exact system-prompt text, accepted JSON reply shapes, and
  the `Tool <name> returned: ...` synthetic tool-result turn format, for
  anyone scripting a fixture/test double/local model rather than relying on a
  real model to infer the format from the prompt.
- Version bumped to 0.4.1 (docs-only; no runtime behavior changed).

### Not completed

- None.

### Notes

- Validation: `npm test` (Node contract suite), `npm run test:browser`,
  `npm run build`, `npm run build:nugget` (drift check), all pass on
  Node 22.22.2. Doc-only change; no test updates required per CLAUDE.md
  (transport/parsing/retries/policy/redaction/agent-loop behavior unchanged).

## 2026-07-09 - Claude

### Changed

- Added `docs/reviews/2026-07-09-audit.md` — a fresh comprehensive review and
  audit of v0.4.0. Verifies the prior audit's fixes landed, scores the project
  across nine metrics (with per-metric improvement guidance), and documents
  new findings: a confirmed agent-loop bug where a tool returning `undefined`
  ends the run with `stopReason: 'error'` (reproduced), deterministic
  request-build errors being retried as `network`, the total-stream timeout
  killing long healthy streams, `promptJson` omitting tool parameter schemas,
  `AgentResult` lacking an `error` field, and Azure's hardcoded `api-version`.
  Includes implementation sketches for Standard Schema typed output,
  `providerOptions` passthrough, reasoning-event passthrough, idle stream
  timeouts, cost accounting, and embeddings. No source changes in this entry.

### Not completed

- None (report only; the findings themselves are documented, not fixed).

### Notes

- Validation: `npm ci`, `npm test` (109 passed, 6 live-gated skipped),
  `npm run test:browser` (109 passed in Chromium), `npm run typecheck`,
  `npm run build`, `npm run build:nugget` + drift check — all pass on
  Node 22.22.2. Live smoke tests not run (no provider credentials).

## 2026-07-09 - Claude

Addresses the correctness/operational findings in
`AI Nugget Comprehensive Review & Au.md`.

### Changed

- **Fixed the Node engine declaration.** `package.json` `engines.node` was
  `>=20`, but `vitest` → `rolldown` requires `^20.19.0 || >=22.12.0`; on an
  older Node 20 patch, `rolldown`'s native binding fails to resolve. Bumped
  `engines.node` to the accurate range and added `.nvmrc` (`22`).
- **Fixed `crypto.randomUUID()` inconsistency in `src/agent/loop.ts`.**
  `callsFromPromptJson` called `crypto.randomUUID()` directly instead of the
  `globalThis.crypto?.randomUUID?.() ?? fallback` pattern used everywhere else
  (`handler.ts`, all four engines), which could throw in a runtime without a
  global `crypto`. Added the same `randomId()` fallback helper.
- **Fixed a pacing bug in `AIHandler`'s `minIntervalMs` (`src/handler.ts`
  `acquire()`).** `lastStarted` was advanced to reserve the next call's start
  time *before* the pacing `sleep()`, but was never rolled back if that sleep
  was aborted (e.g. the caller's `AbortSignal` fired while waiting). A
  canceled call's reservation would still delay every later call by an extra
  `minIntervalMs`. `acquire()` now restores the prior `lastStarted` on abort,
  but only if no other caller has since paced itself off the aborted
  reservation (which must keep that spacing). Added a regression test that
  fails without the fix (observed ~2x `minIntervalMs` delay pre-fix, ~1x
  after).
- **Fixed `testConnection` being a silent no-op for Google.** `GoogleAdapter`
  implements neither `health` nor `listModels`, so `AIHandler.testConnection`
  returned `{ ok: true }` without ever making a network call — a
  misconfigured key or bad `baseUrl` would be reported as healthy. Added a
  `GoogleAdapter.health()` that does a lightweight authenticated
  `GET /v1beta/models`, matching the `health()` pattern the other engines
  already use for connectivity checks.
- Updated `README.md`: corrected the Node version claim (`Node ≥ 20` →
  `20.19+/22.12+`), added the one-time `npx playwright install chromium` step
  before `npm run test:browser`, and pointed at `engines`/`.nvmrc` for the
  exact supported range.

### Not completed

- **Lint/format tooling, coverage thresholds, and a dependency-update
  workflow** (the audit's other "High Priority" items) are process/tooling
  decisions — adding a devDependency and a repo-wide style baseline is bigger
  than the "smallest safe change" this pass targeted, so left for a
  maintainer to opt into deliberately rather than bundled unilaterally with
  bug fixes.
- **`parseArgs`/`safeParse` swallowing malformed tool-call JSON or SSE
  frames** (`openaiChat.ts`, `anthropic.ts`, `ollama.ts`) — left as-is. The
  current behavior (empty-object args, or a skipped line plus the existing
  `stream_anomaly` context event when no terminal `finish_reason` ever
  arrives) is a defensible tradeoff already exercised by tests; changing it
  to throw or emit a new anomaly event is a behavior change worth its own
  review, not a bundled fix.
- **`examples/npm-mini-apps/*` missing lockfiles / using `npm install` over
  `npm ci`** — unchanged; those apps intentionally pin
  `@jxburros/ai-nugget@^0.3.1` from the real npm registry (see the
  2026-07-07 entry below) and touching their install story is out of scope
  for this nugget-focused pass.
- Escaping tool names/descriptions in the `promptJson` system prompt, and
  Anthropic's hardcoded default `max_tokens` — both already documented as
  app-level/intentional in the audit itself; no code change made.

### Notes

- Validation: `npm test` (109 passed, 6 env-gated skips, up from 105),
  `npm run test:browser` (109 passed, headless Chromium), `npm run
  typecheck`, `npm run build`, `npm run build:nugget` (`dist/`/`nugget/`
  regenerated), `npm audit` (0 vulnerabilities). Confirmed the new
  `handler.ts` regression test actually catches the pre-fix bug (temporarily
  reverted the fix; the test failed with a ~2x delay as expected) before
  reapplying it.

## 2026-07-07 - Claude

### Changed

- Addressed the "AI Nugget integration friction" findings in
  `DEVELOPMENT_REPORT.md` (repeated connection setup, brittle JSON
  extraction, and generic error handling across the three
  `examples/npm-mini-apps/` server apps):
  - Added `envConnection()` (`src/connect.ts`, exported from the package
    root) resolving a `Connection` + default `model` from app-owned
    `AI_PROVIDER`/`AI_MODEL`/`AI_KEY_ENV`/`AI_BASE_URL` env vars, replacing
    the connection-setup block every small server app was hand-rolling
    identically. It only reads server-side env — `provider`/`baseUrl` still
    never come from client input. Factored the shared guarded `process.env`
    read into `src/util.ts` (`globalEnv`) and reused it from `envKeySource`.
  - Added a "Recipes" section to `README.md` documenting `envConnection()`,
    a canonical JSON-output-and-validation pattern using the existing
    `extractJsonWithSchema` + `require*` guards (instead of a
    `/\{[\s\S]*\}/` regex + `JSON.parse`), and an `AIError.kind` → HTTP
    status/user-message matrix.
  - Rewrote all three `examples/npm-mini-apps/*/server.mjs` to validate
    model JSON output with `extractJsonWithSchema` (rejecting malformed
    JSON, wrong task counts, non-numeric fields, and out-of-range meter
    values that were previously passed through untrusted) and to map
    `AIError.kind` to HTTP status/user-facing messages via a new copyable
    `ai-error-map.mjs` in each app, instead of leaking `error.message`
    through a generic 500. Left each app's connection setup inline (not
    switched to `envConnection()`) and `verify-install.mjs` unchanged in
    scope, since these apps pin `@jxburros/ai-nugget@^0.3.1` from the real
    npm registry in CI and `envConnection` isn't published yet.
  - Bumped the package to `0.4.0` (new backward-compatible export) and
    regenerated `dist/`, `nugget/`, and `package-lock.json`.

### Not completed

- `envConnection()` is not yet wired into `examples/npm-mini-apps/` — doing
  so requires those apps' `package.json` to depend on `^0.4.0` or later,
  which requires publishing this version first. Publishing is blocked in
  this environment the same way it was in the prior session (`npm whoami`
  returns `ENEEDAUTH`); a maintainer needs to cut a GitHub release to
  trigger `.github/workflows/publish.yml`.
- Did not address the "Example-app shortcomings" or "CI limitation"
  sections of `DEVELOPMENT_REPORT.md` — those are example-app-only gaps the
  report itself distinguishes from AI Nugget integration friction, and the
  Story Choice "no clickable choices" item is already stale (fixed in a
  later commit than the report's evidence base).

### Notes

- Validation: `npm test` (105 passed, 6 env-gated skips), `npm run
  test:browser` (105 passed, proves `connect.ts` isomorphism), `npm run
  build`, `npm run build:nugget`. Manually verified end-to-end against the
  real published `@jxburros/ai-nugget@0.3.1` package: ran `prompt-mirror`'s
  server with an intentionally missing key and confirmed the response was
  `{"error":"The AI service is not configured correctly."}` (no leaked
  internal message) while the server log kept
  `key_unavailable API key unavailable: missing`; also exercised each
  app's new JSON-schema parser directly (three-task-count, numeric-minutes,
  and 0-10 meter-range rejections, plus a happy path with a
  fenced-code-block-wrapped reply) against the real package.

## 2026-07-07 - Codex

### Changed

- Bumped the package to `0.3.1`.
- Made npmjs.org the primary package registry by removing the GitHub Packages
  registry override from `publishConfig`.
- Updated the release workflow to validate once, then publish independently to
  npmjs.org with `NPM_TOKEN` and GitHub Packages with `GITHUB_TOKEN`,
  preserving both package destinations.
- Updated the README Distribution section so consumers install from the normal
  npm registry by default, with GitHub Packages documented as a kept secondary
  path and vendored `nugget/` as the fallback.

### Not completed

- Publishing from this workstation is blocked until npm authentication is
  available (`npm whoami` returns `ENEEDAUTH`).

### Notes

- Validation: `npm ci`; `npm run build`; `npm test` (101 passed, 6 env-gated
  skips); `npm pack --dry-run --json` (`@jxburros/ai-nugget@0.3.1`, 67 files).

## 2026-07-06 - Claude

### Changed

- Documented a Turbopack/bundler-resolution caveat for the vendored `nugget/`
  path in the README's Distribution section (`.js`-suffixed relative imports
  resolve for `tsc` but can fail at runtime in bundlers that don't treat
  `.ts`/`.js` as interchangeable — confirmed with Next.js 16 Turbopack) and
  recommend vendoring `dist/` instead for those consumers.
- Added `examples/model-picker.mjs`: a minimal, model-agnostic reference for
  the "Letting an app's users pick a model" pattern already documented in the
  README — a server-side connection allowlist, `listModels()` with a
  per-connection fallback, defaulting to a local Ollama connection (no API
  key needed) so the example never assumes any single hosted provider is
  configured. Linked from the README section it demonstrates.

### Not completed

- None.

### Notes

- Validation: `npm run build` (produces `dist/` the example imports from),
  `npm test`, `npm run build:nugget` (keep `nugget/`/`dist/` in sync so CI's
  drift check stays green). `node examples/model-picker.mjs` run manually
  against a local Ollama (`ollama pull llama3.2`) to confirm the fallback/
  listing/stream path end-to-end; hosted-connection branches are exercised
  only when their env key is set, consistent with the other examples.

## 2026-07-06 - Claude

### Changed

- Documented `listModels()` as optional-per-adapter in the README: the `anthropic` and `google` engines don't implement it and `AIHandler.listModels()` resolves to `[]` for them (not an error), which isn't visible from the `ProviderCapabilities` table. Added a "Letting an app's users pick a model (best practice)" section covering the pattern found while building a model-picker UI against this library in a consuming app: keep `provider`/`baseUrl` on a server-side allowlist (never client input, since they control where a resolved key is sent), treat `model` as ordinary client input, and use `listModels()` with an app-configured fallback for engines that don't support discovery. Docs-only change, no code/contract changes.

### Not completed

- None.

### Notes

- Validation: docs-only change; no code touched, so the existing `npm test`/`npm run build`/`npm run test:browser` results are unaffected. The pattern was validated in the consuming app (a `GET /api/models` route calling `handler.listModels()` per connection, tested against a fake `openai-compat` server that implements `/models` and one that 404s on it to exercise the fallback path).

## 2026-07-06 - Claude

### Changed

- Added Agent Skills under `.claude/skills/` so AI agents can develop successfully with the nugget: `use-ai-nugget` (integrating the library into a consuming app), `build-agent-loop` (the `@jxburros/ai-nugget/agent` tool-calling layer), `add-provider` (extending the provider profile table), and `develop-nugget` (repo invariants, validation commands, and changelog format).
- Pointed to the skills from `AGENTS.md` (so all agents discover them) and added an "Agent skills" section to `README.md`.

### Not completed

- None.

### Notes

- Validation: documentation-only change (no `src/`, `tests/`, or build changes). Sanity check: `npm test` (101 passed, 6 env-gated skips) and `npm run build` (clean, `dist/` unchanged). `npm run test:browser` and `npm run build:nugget` skipped — no source changes to exercise.

## 2026-07-06 - Claude

### Changed

- Fixed a traceability gap in `AIHandler.stream()`: a throwing `beforeCall` hook now records a failure and yields a redacted error instead of escaping the async generator uncaught (matching the existing `runProbe()` behavior for `listModels`/`testConnection`).
- `redactedError()` now redacts `error.cause.message` in addition to `message`/`raw`, closing the one path where a secret could reach a caller unredacted.
- Removed the dead `rejectResult` plumbing in the agent loop (`runAgent().result` only ever resolved; the reject path was unreachable on every code path) and split tool-result serialization out of the tool-execution try/catch so a non-serializable return value (e.g. a circular reference) is reported distinctly rather than mislabeled as a tool execution failure.
- `extractJson()` now uses a nesting- and string-literal-aware balanced-span scanner instead of first-`indexOf`/last-`lastIndexOf`, so trailing prose with a stray brace, or multiple JSON regions in one response, can no longer get spliced into one bogus parse.
- Documented `validateToolArgs()` as intentionally light validation (object-ness, `required`, top-level `properties[key].type`; no `enum`/nested schemas/`oneOf`/bounds/`pattern`/array `items`/`additionalProperties`) in code and README, and strengthened the README's provider-capabilities section to call out that capabilities are provider-level defaults, not per-model guarantees.
- Added `.github/workflows/live-matrix.yml`: a `workflow_dispatch`/weekly-scheduled job (never on push/PR) that runs `tests/live-smoke.test.ts` against OpenAI, Anthropic, Google, and OpenRouter using per-provider repository secrets, skipping any provider whose secret isn't configured.
- Added regression tests for all of the above (throwing `beforeCall`, `cause` redaction, non-serializable tool result, `extractJson` nesting/string cases).

### Not completed

- npmjs.org publishing was not enabled; GitHub Packages remains the configured registry. Publishing to npm needs an npm account/token decision from the maintainer, so it wasn't wired up unilaterally.

### Notes

- Validation: `npm run build`; `npm run build:nugget`; `npm test` (101 passed, 6 env-gated skips, up from 97); `npm run test:browser` (101 passed, headless Chromium).

## 2026-07-05 - Claude

### Changed

- Fixed deployment-readiness blockers from the AI-Nugget review: handler telemetry now records before `done`, records abandoned streams, removes aborted queue waiters, reserves concurrency slots before min-interval sleeps, stops retrying after visible output, caps `Retry-After`, and redacts yielded handler errors.
- Updated provider and agent correctness: OpenAI/Azure use `max_completion_tokens` and JSON schema response format where supported; Google avoids JSON MIME with tools, sends `responseSchema` when safe, and maps prompt safety blocks; Anthropic/Google batch parallel tool results; OpenRouter has a default `HTTP-Referer`; promptJson history is plain text; integer tool args and approval-modified args are validated; `deadlineMs` now drives an abort signal.
- Added MIT licensing, Node `>=20`, package `main`/`types`/`default` fallbacks, metadata, `sideEffects: false`, package-file pruning, pinned GitHub Actions, CI read permissions, release tag/package-version checking, `prepublishOnly` nugget rebuilds, and a structure-aware nugget hash.
- Routed `listModels()` and `testConnection()` through the governed pipeline with explicit operation IDs so key-bearing probes now hit policy, hooks, redaction, and telemetry.
- Backfilled regression coverage for the lifecycle, provider, key/policy, probe, and agent cases above. Node suite is now 97 deterministic tests plus 6 env-gated live skips.

### Not completed

- npmjs.org publishing was not enabled; GitHub Packages remains the configured registry.

### Notes

- Validation so far: `npm run typecheck`; `npm test` (97 passed, 6 env-gated skips).

## 2026-07-05 - Claude

Closes the v0.3 "adoption-ready" punch list: `toolMode: 'auto'` now does
something real, provider profiles carry capability metadata, the
OpenAI-compatible adapter respects it, and distribution is decided and
documented. Bumped `version` to `0.3.0`.

### Changed

- **`toolMode: 'auto'` is now real.** Previously anything other than
  `'promptJson'` (including `'auto'` and the default) sent native tools
  unconditionally. `runAgent` now resolves `'auto'` per call from
  `profileFor(connection.provider, connection.baseUrl).capabilities.nativeTools`:
  hosted providers (openai, anthropic, google, azure-openai, openrouter, groq,
  deepseek, mistral, together, fireworks) resolve to `native`; local runtimes
  (ollama, lmstudio, llamacpp, vllm) and the `openai-compat` escape hatch
  resolve to `promptJson`, since native tool support there is model-dependent,
  not protocol-guaranteed. An explicit `toolMode: 'native' | 'promptJson'`
  still always wins.
- **Provider capability metadata.** Added `ProviderProfile.capabilities`
  (`nativeTools`, `jsonMode`, `local`, `embeddable`) alongside the existing
  wire-format `quirks`, so apps (and the agent loop) can answer "does this
  provider support native tools / a real JSON mode / run locally?" without
  hardcoding a provider list. `profileFor()` fallback (`openai-compat` and
  unknown providers) gets the conservative local-runtime defaults.
- **OpenAI-compatible adapter respects `supportsUsageInStream`.** The engine
  previously sent `stream_options: { include_usage: true }` on every request
  regardless of profile. It's now conditional on the quirk (only set for
  `openai` and `openrouter` today), so llama.cpp/LM Studio/vLLM/other local
  OpenAI-compatible servers that don't expect the option no longer receive it.
- **Distribution decided: GitHub Packages is the primary path.** Removed
  `"private": true`; added `repository`, `publishConfig` (GitHub Packages
  registry), a `prepublishOnly` build step, and
  `.github/workflows/publish.yml` (publishes on GitHub release). The
  vendorable `nugget/` folder remains the documented fallback for repos that
  can't take a package dependency. README's "Distribution" section spells out
  both paths and the `.npmrc` an app needs.
- **Examples.** Added `examples/` with runnable scripts against `dist/`:
  local Ollama, local llama.cpp, `promptJson` tool-calling, native
  tool-calling (via `auto`), an `ApprovalGate`, and telemetry — see
  `examples/README.md`. None run in CI (they hit real local/hosted
  endpoints), matching the live-smoke-test convention.
- **Tests.** Added coverage for `auto` resolving to native for a hosted
  provider and to `promptJson` for a local-runtime provider, for an explicit
  `toolMode` overriding the resolved default, for capability metadata per
  profile, and for the `stream_options` quirk gating (79 tests, was 72).

### Not completed

- None.

### Notes

- Validation: `npm test` (79 passed, 6 env-gated skips), `npm run test:browser`
  (79 passed in headless Chromium), `npm run build`, `npm run build:nugget` —
  `dist/` and `nugget/` regenerated so the committed builds are not stale.
  Live smoke tests skipped (env-gated, not run). Manually ran each new example
  under `examples/` against `dist/`; without local Ollama/llama.cpp or an API
  key present they fail honestly (a typed/logged error, not a crash or a
  silent no-op).

## 2026-07-05 - Claude

### Changed

- **`promptJson` mode can request several tools per turn.** `callsFromPromptJson`
  now parses the batched `{"tools":[…]}` form and a bare array of directives in
  addition to the single `{"tool","input"}` object, so a promptJson-mode model
  reaches parity with native multi-tool calling. Malformed entries are skipped,
  not thrown. The injected system instruction now documents both forms. Added an
  agent test covering two tools from one promptJson turn (72 tests, was 71).
- **Archived background docs.** Moved `report.md`, `development-plan.md`, and
  `ai-handler-handoff.md` under `docs/archive/`; `design.md` remains the living
  contract. Updated `README.md` and `design.md` cross-references accordingly.

### Not completed

- None.

### Notes

- Validation: `npm test` (72 passed, 6 env-gated skips), `npm run test:browser`
  (72 passed), `npm run build`, and `npm run build:nugget` — `dist/` and
  `nugget/` regenerated so the committed builds are not stale. Live smoke tests
  skipped (env-gated, not run).

## 2026-07-05 - Claude (follow-up: browser CI + live smoke)

Resolves the two items left open in the entry below — headless-browser CI and
env-gated live smoke tests (design §10 / development-plan Phase 2).

### Changed

- **Headless-Chromium test run.** Added `vitest.browser.config.ts` (Playwright
  provider via `@vitest/browser-playwright`) and a `test:browser` script that
  runs the full contract suite in a real browser, proving the isomorphism claim.
  The config prefers a pre-provisioned Chromium (`CHROMIUM_PATH` /
  `/opt/pw-browsers/chromium`) and otherwise falls back to Playwright's own
  download, so it works both in sandboxes and in GitHub CI. Added a `browser`
  CI job (`npx playwright install --with-deps chromium` → `npm run test:browser`).
  Dev-only deps added: `@vitest/browser`, `@vitest/browser-playwright`,
  `playwright` (no runtime deps changed).
- **Env-gated live smoke tests.** Added `tests/live-smoke.test.ts` (+ `test:live`
  script), skipped unless `AI_HANDLER_LIVE=1`, exercising the real wire path
  against a live provider (local Ollama by default; any profile via
  `AI_HANDLER_LIVE_PROVIDER`/`_MODEL`/`_BASE_URL`/`_KEY`/`_KEY_ENV`). Covers
  connection health, model listing, streaming (deltas/usage/timing), buffered
  `chat()`, and optional JSON-mode (`AI_HANDLER_LIVE_JSON=1`) and agent tool-loop
  (`AI_HANDLER_LIVE_TOOLS=1`) checks. Excluded from the browser project.

### Not completed

- None.

### Notes

- Validation: `npm test` → 71 pass, 6 live tests skipped (gate off).
  `npm run test:browser` → **71 pass in headless Chromium**. `npm run build`
  clean. The live gate was confirmed to *activate* under `AI_HANDLER_LIVE=1`
  (it ran and failed honestly with no local Ollama present), proving it exercises
  the wire path rather than silently skipping. No live provider runs in CI.
- `dist/`/`nugget/` are unchanged this round (no `src/` edits); only tests,
  config, docs, and dev dependencies changed.

## 2026-07-05 - Claude

Completes the AI Nugget from the working scaffold described in
`ai-handler-handoff.md` up to the v0.2.0 milestone (core pipeline + provider
contract suite + agent layer). Bumped `version` to `0.2.0`.

### Changed

- **Transport (Phase 1 hardening).** Streaming now keeps the merged
  timeout+abort signal alive for the *whole* stream lifetime instead of only the
  connection handshake, so external cancellation and the timeout apply
  mid-stream. Replaced `postJsonResponse` (which cleaned up its own timeout in a
  `finally`, severing the abort link before the body streamed) with
  `postResponse`, and moved timeout ownership into each engine's `stream()` via
  the shared `streamTimeout`/`streamError` helpers in `adapters/engines/base.ts`.
- **Anthropic engine (Phase 2).** Implemented the full SSE event sequence
  (`message_start`, `content_block_start/delta/stop`, `message_delta`,
  `message_stop`), native `tool_use` streaming via `input_json_delta`
  accumulation keyed by content-block index, and the **forced-tool JSON mode**
  for `responseFormat: { type: 'json' }` (a synthetic `json_output` tool with
  `tool_choice`) — closing the portfolio-wide "Anthropic has no JSON mode" gap.
  Added `stop_reason` → `finishReason` mapping, tool-call/tool-result message
  round-tripping, and the required `anthropic-version` header to the profile.
- **Google/Gemini engine (Phase 2).** Added `functionCall` part parsing into
  `tool_call` events, `functionResponse`/`functionCall` message round-tripping,
  `toolConfig.functionCallingConfig` from `toolChoice`, `finishReason` mapping
  (incl. `SAFETY` → `content_filter`), stop sequences, and non-SSE array body
  handling.
- **Ollama engine (Phase 2).** Fixed the native tools payload to the
  `{ type: 'function', function: {…} }` shape, added `/api/show`
  context-window + capability probing to `listModels` (best-effort, degrades
  gracefully), `done_reason` → `finishReason` mapping, tool-call arg handling,
  and JSON-schema `format` passthrough.
- **OpenAI-compatible engine (Phase 2).** Added `finish_reason` mapping
  (`length`/`content_filter`/`tool_calls`), a `stream_anomaly` context event
  when a stream ends without a terminal `finish_reason`, tolerance for malformed
  SSE frames, and tool `name` passthrough on tool-result messages.
- **Handler pipeline (Phase 3).** Key-resolution failures
  (`missing`/`locked`/`denied`) are now recorded as a `CallRecord` and yielded as
  an `error` event instead of throwing out of `stream()` — the "one record per
  call, including failures" contract now holds for every seam. Made metadata
  redaction robust: non-JSON-serializable metadata (circular refs, BigInt) is
  replaced with a sentinel instead of crashing the telemetry path.
- **Agent loop (Phase 3b).** Fixed a latent bug where `return yieldDone(...)`
  returned the terminal sub-generator from the async generator without
  delegating to it — so `agent_done` was never emitted and the `result` promise
  never resolved. Now delegates with `yield*`. Added handling for handler-level
  failures surfaced as `error` events (auth, policy, cancellation) so the loop
  stops with an honest `stopReason` rather than a silent empty completion. Tool
  result messages now carry the tool `name` (needed for Gemini round-trips).
- **Types.** Added an optional `ChatMessage.name` (tool-result naming) — a
  backward-compatible extension used by the OpenAI and Gemini engines.
- **Repo hygiene (Phase 0).** Added `.gitignore`, this `CHANGELOG.md`, and a
  GitHub Actions CI workflow (typecheck/build + contract tests on Node 18/20/22,
  plus a `nugget-drift` job that fails if committed `dist/`/`nugget/` are stale).
- **Docs.** Rewrote `README.md` to reflect the completed engines, agent layer,
  provider matrix, and validation commands.

### Not completed

- **Headless-browser CI** and **live env-gated smoke tests** — both addressed in
  the follow-up entry above (this entry's original state is preserved for
  history).
- **Downstream adoption (Phases 4–8).** No changes were made to the five
  portfolio repos (AI-model-test, AI-Server-Studio, Blobsmith, locus-os,
  ai-agent-skills); those are separate per-repo efforts governed by each repo's
  own process. This change completes only the shared nugget itself.
- **Git tags `v0.1.0`/`v0.2.0`** were not pushed (outward-facing repo mutation);
  the milestone is reflected in `package.json` version `0.2.0`.

### Notes

- Validation: `npm run build` (tsc, clean) and `npm test` (Vitest) both pass —
  **71 tests across 12 files** (up from 9/4 at handoff). New suites:
  `engine-openai`, `engine-anthropic`, `engine-google`, `engine-ollama`,
  `profiles`, `agent`, `handler-pipeline`, plus the original transport/json/
  keys-redact/handler tests. `npm run build:nugget` regenerates the stamped
  `nugget/`. No live network calls were made.
- Contract coverage per engine: happy-path streaming, buffered-despite-`stream`,
  native tool-call round-trip, forced-tool JSON mode (Anthropic), 401/429/500
  classification, Retry-After, malformed frames, stream anomaly, first-token
  latency, usage normalization, and mid-stream abort.
- Governance still ships **neutral** — no default block patterns; only the
  `blocklistPolicy`/`allowlistPolicy`/`composePolicies` constructors.

### Release infrastructure migration — 2026-10-20

- Adopt the unified release manifest, version-advance validation, manual main-only planning, complete artifact staging, and verified draft publisher. Preserve local packaging, existing updater trust, and distribution identities.
- Validation: shared engine tests, workflow lint, and prepared manifest/version checks. Native/hosted consumer release dry runs and publication remain unverified until the migration is merged and credentials/settings are checked.

## 2026-10-21 — Release check fixes

### Changed

- Refresh the Vitest family and vulnerable transitive build/lint dependencies while preserving zero runtime dependencies.

### Notes

- 215 tests pass in Node and Chromium; both distribution builds pass.
