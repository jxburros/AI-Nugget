# AI Nugget 0.8.2 audit and Studio integration notes

Reviewed 2026-12-21 against Nugget `bdeb557` and AI Server Studio
`ed3155bbf59e92914fd18e7d0007a3a1b9188424`. Studio was read-only.
Its backend depends on `^0.7.4`, which excludes 0.8.x. This review
covers the library, generated packages and examples. It does not certify
live endpoints or a deployed Studio build.

## Findings from Studio

The paths below are relative to Studio's `app/backend/src`. The
[contract tests](../tests/studio-integration.test.ts) exercise the shared
behavior directly through the public handler.

| Studio evidence | Change in Nugget | What the host still owns |
|---|---|---|
| `aiNugget.ts` gates pinned connections on a transport capability | Both `transportCapabilities.connectionFetch` and `AIHandler.supportsConnectionFetch` advertise support. A trusted connection fetch wins for retries, probes, listing, signing and embeddings. | Bind a guarded fetch to the correct host, check destinations and redirects, and enforce certificate pins. |
| `cloud/keys.ts` and `aiNugget.ts` supplement short-key masking | The handler registers exact secrets, masks known auth headers and metadata, removes transport functions from hooks and redacts before shortening errors. | Secure storage, key rotation and sanitizing app logs, prompts and raw tool results. |
| `services/providerError.ts` recovers nested provider errors | HTTP classification reads nested messages and recognizes context overflow. Safe request IDs, returned models and retry delays survive normalization. | User-facing messages, recovery choices and model fallback. |
| `services/agentLoop.ts` limits calls and handles local tool dialects | No tool instructions for an empty list. Complete JSON directives can use local aliases. A logical call cap, bounded error feedback and abortable approvals share the agent loop. | Set remaining per-session budgets, choose tools and approve side effects. |
| `runtime/ollamaAdapter.ts` and `services/agentHarness.ts` handle local state | Matching tool turns can replay thinking privately. Catalogs expose digests and optional loaded state. Existing provider options carry context and keep-alive controls. | Schedule loads, choose context sizes and manage local memory. |
| `cloud/providers.ts` and `services/reasoningEffort.ts` maintain provider differences | Reuse the existing Meta profile, capability table and effort mapping. Preserve reported reasoning and cache counts through agent turns. | Check model-specific support, migrate Perplexity IDs, update pricing and preserve user settings. |

## Two review passes

The first pass traced configuration through policy, credentials, transport,
adapters and telemetry. It found implicit credential reuse, missed model pages,
invalid embeddings accepted as results, incomplete diagnostics and retries
after media output. It also found that awaiting an agent result without
consuming events could hang. These cases now have regression coverage.

The second pass tested failure paths across the updated components. It caught
incomplete tool turns, duplicate call IDs, cancellation during approval and
before execution, a stream left open after the SSE terminator, and credential
echoes in escaped metadata and rate-limit labels. It also caught missing
Gemini call IDs, loss of tool media and Ollama state, and an invalid model
selection in the Steel Chat demo. See the [agent tests](../tests/agent.test.ts),
[provider matrix](../tests/studio-integration.test.ts) and
[demo verification](../examples/steel-chat/verify.mjs).

## Issue review

| GitHub issue | Outcome |
|---|---|
| [#27](https://github.com/jxburros/AI-Nugget/issues/27), [#91](https://github.com/jxburros/AI-Nugget/issues/91) | The original root findings did not reproduce. Updated compatible development locks and fixed the Next.js starter dependency findings. Root and eight isolated example installs reported zero npm audit findings. |
| [#76](https://github.com/jxburros/AI-Nugget/issues/76) | Repaired fences, table cells, headings and spacing. The [Markdown configuration](../.markdownlint-cli2.jsonc) covers maintained guides and excludes archived reviews. |
| [#77](https://github.com/jxburros/AI-Nugget/issues/77) | Both matches traced to synthetic repeated-hex fixtures in commit `f59b725`. Generate the fixture during testing. Only the two historical fingerprints are excluded. No real credential was identified in these matches. |
| [#78](https://github.com/jxburros/AI-Nugget/issues/78) | The referenced publish workflow has been replaced. Checked current workflows with actionlint and ShellCheck. |
| [#79](https://github.com/jxburros/AI-Nugget/issues/79), [#86](https://github.com/jxburros/AI-Nugget/issues/86) | Provider-specific key defaults and optional strict configuration. See [recipes](recipes.md#env-based-connection-setup). |
| [#80](https://github.com/jxburros/AI-Nugget/issues/80), [#87](https://github.com/jxburros/AI-Nugget/issues/87) | Extended the built-in validation subset and documented limits, approvals and [defaults](agent-loop.md#defaults-at-a-glance). |
| [#81](https://github.com/jxburros/AI-Nugget/issues/81), [#89](https://github.com/jxburros/AI-Nugget/issues/89) | Added lint to CI and the existing [13-level QA profile](../.ai/qa.yaml). External QA runner configuration was outside this change. |
| [#84](https://github.com/jxburros/AI-Nugget/issues/84) | Extended existing [discovery](providers.md#model-discovery) and made the picker list catalogs without starting inference by default. |
| [#85](https://github.com/jxburros/AI-Nugget/issues/85) | Unknown engines fail explicitly. Custom provider names still use the documented compatible endpoint with an explicit base URL. |
| [#94](https://github.com/jxburros/AI-Nugget/issues/94) | Ran the browser library suite in Chromium. Added HTTP and headless UI checks to CI for a mocked chat, model selection, resetting history when changing providers and recovering after a network failure. |
| [#103](https://github.com/jxburros/AI-Nugget/issues/103) | [Seven capability decisions](capability-review.md#verification-record) include verified behavior and deferred work. Keep the tracker open for live verification. |

## Verification and limits

- Node 20.20.2, 22.24.0 and 24.22.3 passed 402 tests each, up from 324. Six opt-in live tests were skipped on each Node version. Chromium passed the same 402 offline tests. Node 24 coverage reached 93.83% of lines and 79.99% of branches.
- The matrix routes one mocked chat through each of 33 named profiles. The protocol suites test individual features. Neither proves that a vendor currently accepts every option or that a particular model remains available.
- Clean install, lint, typecheck, ESM and CommonJS builds, vendorable copies, package dry run and installation from the packed archive passed. Both module systems completed a mocked agent call from the installed archive.
- Verified Express and desktop Ollama against fixtures, module resolution, Next.js production build, a Wrangler dry run and a local Miniflare round trip. The three mini-apps checked syntax and imports with the published 0.8.0 package. No external deployment was attempted.
- No live provider credentials or running Ollama daemon were used. Before a Studio rollout, test a real paired host and its certificate policy, validate billing against provider usage, and check the [upgrade notes](../UPGRADING.md) including the 0.8.0 endpoint changes.
