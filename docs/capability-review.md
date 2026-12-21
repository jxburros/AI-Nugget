# AI Nugget capability review

Opened 2026-12-20. The [0.8.2 verification record](#verification-record) tracks the scope and limits of the first evaluation. Unchecked items still need follow-up.

AI Nugget translates requests and responses through its existing handler. Keep the core isomorphic and dependency-free. The host owns pricing policy, routing, credentials, approvals and long-lived workflow state.

## Work list

- [ ] **1. Adapter coverage** Check existing profiles before adding Bedrock, Foundry, Vercel AI Gateway or alternatives. Record endpoint, authentication requirements and unsupported options. Keep signing or privileged SDKs outside the core.

- [ ] **2. Responses** Exercise OpenAI Responses and Open Responses continuation, persistent reasoning, cancellation, errors and opaque state IDs. Avoid logging private reasoning or credentials.

- [ ] **3. Tools** Test multiple tool IDs, asynchronous completion, deferred schemas, structured results and image or file blocks. Cover Gemini Interactions, Anthropic async tools and hosted MCP. Leave execution permissions with the host.

- [ ] **4. Accounting** Verify 0.8 promptCache, cachedInputTokens, cacheWriteTokens and rate-limit reporting. Preserve reasoning, batch, long-context and search usage where reported. Distinguish unknown and zero without double counting.

- [ ] **5. Specialists** Compare OpenAI Decisions, Gemini Decision 2 and local typed decisions. Preserve choice labels, scores and unsupported capability errors. Never fabricate calibrated probabilities.

- [ ] **6. Media and agents** Check native audio and video inputs. Assess GPT-Live, Gemini Live, Muse Realtime Voice and managed agents through optional host adapters when session transports exceed the fetch pipeline.

- [ ] **7. Discovery and diagnostics** Propagate returned model revisions, retirement notices, retry hints and safe request IDs. Test redacted telemetry, aborts and unavailable endpoints in Node, browsers and workers.

## Closing an item

Record the tested version, environment, evidence link and result for each item. Mark it verified, proposed, deferred or declined with a reason. Split implementation work into focused issues. Recheck affected results when a dependency or contract changes.

## Verification record

Evaluated 2026-12-21 for 0.8.2 on Node 20, 22, 24 and Chromium with
mocked provider responses. The [audit](studio-audit.md) records versions,
worker scope and integration checks. All seven rows share that environment.

| Area | Verified evidence | Deferred or declined |
|---|---|---|
| 1. Adapters | [Cloud tests](../tests/cloud-providers.test.ts), [coordinates and credentials](cloud-providers.md) and [profile matrix](../tests/studio-integration.test.ts) cover Bedrock, Vertex, Azure v1 and Vercel profiles. | Dedicated Foundry support needs its own protocol fixtures. Keep privileged signing and account setup in the host. |
| 2. Responses | [Protocol tests](../tests/engine-cloud-protocols.test.ts) and [continuation tests](../tests/studio-integration.test.ts) cover replay, opaque IDs, failures and private state. [Provider storage](providers.md#correlating-a-response) stays opt-in. | Live continuation and retention behavior require a configured provider account. Local abort stops the request and cannot guarantee remote job cancellation. |
| 3. Tools | [Agent](../tests/agent.test.ts), [hosted MCP](../tests/features-0.8.test.ts) and [integration](../tests/studio-integration.test.ts) tests cover IDs, multiple results, structured failures, approval cancellation, file and image turns. | Gemini Interactions, Anthropic asynchronous completion and deferred schemas require lifecycle and wire fixtures outside the current synchronous turn contract. |
| 4. Accounting | [Cache and quota tests](../tests/features-0.8.test.ts) and [usage tests](../tests/studio-integration.test.ts) preserve zeroes and optional breakdowns. [Gemini thought counts](https://ai.google.dev/api/generate-content) and [Chat completion details](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) need different handling to avoid double counting. | No inferred batch discounts, context tiers or search charges. Dedicated fields for these dimensions await representative payloads. Aggregates only sum reported breakdowns. |
| 5. Specialists | [Typed output tests](../tests/json.test.ts) and [schema support](../tests/features-0.8.test.ts) support local validated choices. The schema author supplies valid labels and bounds. | OpenAI Decisions and Gemini Decision 2 need distinct verified contracts. A schema-valid score provides no calibration guarantee. |
| 6. Media and agents | [Media tests](../tests/multimodal-reasoning.test.ts) and the [input table](providers.md#multimodal-input-and-media-output) document supported fetch payloads and unsupported combinations. | GPT-Live, Gemini Live, Muse Realtime Voice and managed sessions require transport or session ownership beyond this library. Keep those adapters separate. |
| 7. Diagnostics | [Integration tests](../tests/studio-integration.test.ts) exercise revisions, IDs, aborts, missing probes, nested errors and sanitized telemetry. Worker verification covers a mocked successful request. | No guessed retirement schedule. Dedicated retirement notices and worker parity for all failure paths need fixtures. |
