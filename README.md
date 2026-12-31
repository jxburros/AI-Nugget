# AI Nugget

<img src="assets/ai-nugget-logo.png" alt="AI Nugget official logo" width="180" />

**Version 0.8.4** · [Recent updates](#recent-updates) · [Documentation](#documentation) · [Changelog](./CHANGELOG.md) · [Upgrading](./UPGRADING.md)

A small, zero-dependency TypeScript library for calling AI model providers. Every
call goes through one pipeline, whichever provider you use:

```text
policy → key resolution → beforeCall hook → concurrency/retry → provider adapter → redacted telemetry
```

- **41 provider profiles over 6 protocol engines**, from OpenAI, Anthropic and
  Gemini to Ollama and any OpenAI-compatible server.
- **Runs anywhere with web-standard APIs:** Node, browsers, Web Workers and edge
  runtimes.
- **Typed throughout:** streaming events, tool calls, errors, usage and results
  have the same shape for every provider.
- **An optional agent loop** with budgets and approval gates.

Your app chooses models, writes prompts, stores secrets and sets policy.

## Quick start

Requires Node `^20.19.0` or `>=22.12.0`.

```bash
npm install @jxburros/ai-nugget
```

```ts
import { AIHandler, envKeySource, type ChatRequest, type Connection } from '@jxburros/ai-nugget';

const handler = new AIHandler({ keySource: envKeySource() });

const conn: Connection = {
  id: 'main',
  provider: 'openai',
  keyRef: { kind: 'env', name: 'OPENAI_API_KEY' },
};
const req: ChatRequest = {
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Hello!' }],
};

// Wait for the whole answer. Failures throw a typed AIError.
const result = await handler.chat(conn, req);
console.log(result.text, result.usage, result.finishReason);

// Or stream it. Failures arrive as an `error` event.
for await (const event of handler.stream(conn, req)) {
  if (event.type === 'delta') process.stdout.write(event.text);
  if (event.type === 'done') console.log('\n', event.result.usage);
  if (event.type === 'error') console.error(event.error.kind, event.error.message);
}
```

To use a local model, change the connection and the model name. No key is needed:

```ts
const local: Connection = { id: 'local', provider: 'ollama' }; // http://localhost:11434
const reply = await handler.chat(local, { ...req, model: 'llama3.2' });
```

CommonJS works too: `const { AIHandler } = require('@jxburros/ai-nugget')`. For a
running server, copy a starter from
[`examples/integrations/`](./examples/integrations/).

## Before production

1. **Keep `provider` and `baseUrl` on the server.** They decide where your API key
   is sent. Hold connections in a server-side allowlist and let clients pick an
   id ([security](./docs/security.md#ssrf-caller-controlled-baseurl)).
2. **Set a policy.** Without one, every provider and model is allowed and the
   handler logs a notice at startup
   ([governance](./docs/security.md#governance-is-neutral-by-default)).

```ts
import { allowlistPolicy } from '@jxburros/ai-nugget';

const governed = new AIHandler({
  keySource: envKeySource(),
  // Entries are model-name prefixes: 'gpt-4o' also allows 'gpt-4o-mini'.
  policy: allowlistPolicy({ openai: ['gpt-4o'], ollama: ['*'] }),
});
```

## Providers

| Group | `provider` values |
|---|---|
| Model makers | `openai`, `anthropic`, `google`, `mistral`, `cohere`, `deepseek`, `meta`, `moonshot`, `perplexity`, `minimax`, `zai`, `xiaomi`, `stepfun` |
| Gateways and inference hosts | `openrouter`, `vercel`, `groq`, `cerebras`, `together`, `fireworks`, `huggingface`, `deepinfra`, `sambanova`, `nebius`, `baseten`, `novita`, `siliconflow`, `digitalocean` |
| Cloud platforms | `azure-openai`, `azure-openai-v1`, `bedrock`, `vertex`, `cloudflare`, `dashscope`, `byteplus` |
| Local and self-hosted | `ollama`, `lmstudio`, `llamacpp`, `vllm`, `nvidia` |
| Any compatible server | `openai-compat`, `open-responses` |

Set `protocol: 'responses'` or `protocol: 'converse'` on a connection to use those
wire formats where the provider supports them. All profiles are tested against
mocked responses; the [verification table](./docs/providers.md#verification-status)
shows which ones are also set up for live smoke tests. Azure, Bedrock, Vertex, Cloudflare and
NVIDIA setup is in [cloud providers](./docs/cloud-providers.md).

## What it does

| Capability | How |
|---|---|
| Chat and streaming | `chat()`, `stream()`; text, images, audio, video and files where the protocol supports them |
| Validated JSON | `chatParsed()` with a Zod, Valibot or ArkType schema and one corrective retry; `extractJson()` helpers without one |
| Embeddings | `embed()` on Ollama and OpenAI-compatible profiles that offer them |
| Discovery and health | `listModels()`, `testConnection()`, `prewarm()` |
| Model settings | `reasoningEffort`, `speed`, `verbosity`, `promptCache` and [other settings](./docs/providers.md#request-settings), mapped per provider; `providerOptions` passes native fields through |
| Retries and limits | Up to 3 attempts by default, with jitter and `Retry-After` support; a chat call is never retried once output has started. Concurrency and pacing apply [per handler instance](./docs/reliability.md#concurrency-and-rate-limits-are-per-instance) |
| Keys | `KeySource` for environment, in-memory, literal, chained or custom storage |
| Governance | `allowlistPolicy`, `blocklistPolicy`, `mcpServerAllowlistPolicy`, `composePolicies`, and a `beforeCall` hook that can deny a call |
| Telemetry | One redacted `CallRecord` per handler call, including failures, with an optional `pricing` hook |

## Agent loop

`runAgent` handles the back-and-forth between a model and your tools, through the
same pipeline:

```ts
import { defineTool, runAgent } from '@jxburros/ai-nugget/agent';

const getWeather = defineTool({
  name: 'get_weather',
  description: 'Current weather for a city',
  parameters: {
    type: 'object',
    properties: { city: { type: 'string' } },
    required: ['city'],
  },
  execute: async ({ city }: { city: string }) => ({ city, tempC: 21 }),
});

const run = runAgent({
  handler,
  connection: conn,
  model: 'gpt-4o-mini',
  tools: [getWeather],
  messages: [{ role: 'user', content: 'What is the weather in Oslo?' }],
  budget: { maxSteps: 5, deadlineMs: 60_000 },
});

const { finalText, stopReason } = await run.result;
```

Iterate over `run` instead to receive events as they happen. Mark a tool
`sideEffects: true` and it only executes after your `approval` function allows it.
On local runtimes, where native tool calling depends on the model, the loop defaults
to a JSON prompt protocol instead. See [agent loop](./docs/agent-loop.md).

If you write your own tool loop, copy `result.providerState` onto the assistant
message unchanged, and keep it out of logs and displays. Some providers need it to
continue a turn; `runAgent` does this for you.

## Recent updates

### 0.8.4

- Rewrote this README and [archived the previous one](./docs/archive/2026-12-31-readme.md).
  The library code is the same as 0.8.3.
- Corrected outdated release, CI and verification details in the docs.

### 0.8.3

- **Speed levels:** `speed: 'flex' | 'standard' | 'fast' | 'ultrafast'`, with the
  tier you were served on `result.serviceTier` ([docs](./docs/providers.md#speed)).
- **More request settings** for chat and agent runs, including `verbosity`,
  `topK`, `seed`, `logprobs` and `toolChoice: 'required'`. A `setting_unsupported`
  event tells you when a protocol has no field for one.
- **Current Claude and Gemini 4 models** get the reasoning format they expect.
- **New profiles:** `nebius`, `baseten`, `novita`, `siliconflow`, `digitalocean`,
  `byteplus`, `xiaomi` and `stepfun`.

### 0.8.2

- **Per-connection transport:** set `fetch` on a connection for local TLS, proxies
  or signed requests ([docs](./docs/recipes.md#env-based-connection-setup)).
- **Better model discovery:** cancellation, paged Anthropic and Gemini catalogs, and
  Ollama running status ([docs](./docs/providers.md#model-discovery)).
- **Safer agent runs:** a `maxModelCalls` budget, cancelable approvals, and
  incomplete tool turns are rejected.

### 0.8.0

- **Prompt caching, rate-limit data and hosted MCP servers** through `promptCache`,
  `result.rateLimit` and `mcpServers`.
- **Audio, video and file input**, plus generated media on `result.media`.
- **New profiles:** `open-responses`, `meta` and `vercel`.
- **Two changes to check when upgrading:** `perplexity` uses the Orchestrator API
  and its model IDs (such as `perplexity/sonar`), and `usage.inputTokens` always
  includes cached tokens.

Read [UPGRADING](./UPGRADING.md) before changing versions. Older releases are in the
[changelog](./CHANGELOG.md).

## Documentation

| Doc | Covers |
|---|---|
| [Providers](./docs/providers.md) | Profiles, capabilities, request settings, multimodal input, model discovery |
| [Cloud providers](./docs/cloud-providers.md) | Azure, Bedrock, Vertex and other hosted setup, token refresh, request signing |
| [Reliability](./docs/reliability.md) | Timeouts, retries, idempotency, rate limits, prompt caching, error kinds |
| [Security](./docs/security.md) | Key handling, redaction, SSRF, prompt injection, MCP servers, governance |
| [Agent loop](./docs/agent-loop.md) | Tool modes, budgets, approval, argument validation |
| [Recipes](./docs/recipes.md) | Environment config, JSON output, error handling, telemetry |
| [Integrations](./docs/integrations.md) | Express, Next.js, Cloudflare Workers, Ollama and packaging checks |
| [Distribution](./docs/distribution.md) | Commands, live tests, GitHub Packages, vendoring `nugget/` |
| [Design](./design.md) | The original v1 design and the reasoning behind it |
| [Examples](./examples/README.md) | Runnable scripts, a chat demo and small apps |

## Contributing

Start with [AGENTS.md](./AGENTS.md), which sets out the project's rules and the
[test a new feature has to pass](./AGENTS.md#feature-admission-test).
Task guides for people and coding agents are in `.claude/skills/`.

```bash
npm install
npm run lint
npm test
npx playwright install chromium   # once, before the browser tests
npm run test:browser
npm run build && npm run build:nugget
```

Every change merged to `main` advances the version in `release.json` and the files
that mirror it. Releases are published by running the **Release** workflow from
`main`, with a dry run first. See [release integration](./.release/README.md).

## License

MIT. Developed by **Jeffrey** ([`jxburros`](https://github.com/jxburros)) through
**JX Holdings, LLC**.
