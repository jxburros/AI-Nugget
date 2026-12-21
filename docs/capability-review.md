# AI Nugget capability review

Reviewed 2026-12-20. These are candidates for evaluation. Existing behavior in the [README](../README.md) remains the baseline. No release is assigned.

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
