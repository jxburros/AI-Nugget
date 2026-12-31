import type { RequestSpeed } from '../types.js';

export type EngineName = 'openaiChat' | 'responses' | 'converse' | 'anthropic' | 'google' | 'ollama';
export type AuthMode = 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'api-key-header' | 'none';

/**
 * Answers the capability questions apps need before choosing behavior —
 * distinct from `quirks`, which are wire-format details an adapter consults
 * to build a request. These are per-provider defaults, not per-model: a
 * specific model behind a `true` profile can still lack a capability (a tiny
 * Ollama model ignoring `tools`), and callers that know better should pass an
 * explicit `toolMode` rather than rely on `auto`.
 */
export interface ProviderCapabilities {
  /** Native tool/function-calling is reliable for this provider's protocol, not just model-dependent. Drives `toolMode: 'auto'` in the agent loop. */
  nativeTools: boolean;
  /** A provider-enforced structured-output mode exists (not just prompt-and-hope JSON). */
  jsonMode: boolean;
  /** Runs on localhost / user-controlled infrastructure rather than a hosted cloud API. */
  local: boolean;
  /** Meant to run embedded alongside the app (a local sidecar process) rather than accessed as a standalone hosted service. */
  embeddable: boolean;
}

export interface ProviderProfile {
  engine: EngineName;
  defaultBaseUrl?: string;
  auth: AuthMode;
  defaultHeaders?: Record<string, string>;
  capabilities: ProviderCapabilities;
  quirks?: {
    /** Explicit operation restrictions for newly integrated services. */
    embeddings?: boolean;
    responsesStreaming?: boolean;
    preserveAssistantState?: boolean;
    /** Fail honestly when a service has no lightweight probe. */
    unsupportedProbe?: boolean;
    keyOptional?: boolean;
    modelOptional?: boolean;
    urlTemplate?: string;
    supportsUsageInStream?: boolean;
    maxTokensRequired?: boolean;
    maxTokensParam?: 'max_tokens' | 'max_completion_tokens';
    supportsJsonSchema?: boolean;
    /**
     * Default value for the `{apiVersion}` token in `urlTemplate` (Azure OpenAI).
     * Overridable per call via `ChatRequest.providerOptions.apiVersion`, so a
     * retired Azure api-version never requires a library release.
     */
    apiVersion?: string;
    /**
     * Provider honors an `Idempotency-Key` request header. When set, the handler
     * attaches one key per logical call and reuses it across retries, so a retry
     * after a connection drops post-generation is deduped by the provider rather
     * than billed twice. Left off unless the provider documents the header —
     * sending an unknown header is harmless, but claiming the guarantee is not.
     */
    supportsIdempotencyKey?: boolean;
    /**
     * Provider takes OpenAI-family prompt-cache fields (`prompt_cache_key`,
     * `prompt_cache_retention`) for `ChatRequest.promptCache`. Off means the
     * request carries none and a `prompt_cache_unsupported` event is emitted.
     */
    promptCache?: boolean;
    /**
     * Request-body fragment that selects each {@link RequestSpeed}. A speed
     * missing here is not sent and emits `setting_unsupported`.
     */
    speeds?: Partial<Record<RequestSpeed, Record<string, unknown>>>;
    /** Body field for `ChatRequest.seed` (default `seed`). */
    seedParam?: 'seed' | 'random_seed';
    /** Body field for `ChatRequest.endUserId` (default `user`). */
    endUserParam?: 'user' | 'safety_identifier';
  };
  listModelsPath?: string;
  healthPath?: string;
  /** Wire protocol used when the connection does not set `protocol` (default: the engine's own). */
  defaultProtocol?: 'responses';
}

const HOSTED_CLOUD: ProviderCapabilities = { nativeTools: true, jsonMode: true, local: false, embeddable: false };
const LOCAL_RUNTIME: ProviderCapabilities = { nativeTools: false, jsonMode: false, local: true, embeddable: true };

/** `speeds` for the common case: a top-level `service_tier` with provider-specific values. */
function serviceTiers(values: Partial<Record<RequestSpeed, string>>): Partial<Record<RequestSpeed, Record<string, unknown>>> {
  return Object.fromEntries(Object.entries(values).map(([speed, value]) => [speed, { service_tier: value }]));
}
const PRIORITY_TIERS = serviceTiers({ flex: 'flex', standard: 'default', fast: 'priority' });
// Vercel AI Gateway's cross-provider option; `standard` is what omitting it means.
const VERCEL_SPEEDS = { flex: { providerOptions: { gateway: { serviceTier: 'flex' } } }, fast: { providerOptions: { gateway: { serviceTier: 'priority' } } }, ultrafast: { service_tier: 'ultrafast' } };
const OPENAI_TIERS = serviceTiers({ flex: 'flex', standard: 'default', fast: 'priority', ultrafast: 'ultrafast' });

/**
 * The provider keys that have a profile in {@link PROVIDER_PROFILES}. Used to
 * type `Connection.provider` so IDEs autocomplete valid names and typos are a
 * compile error rather than a silent fall-through to `openai-compat`.
 */
export type KnownProvider =
  | 'openai'
  | 'azure-openai'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'mistral'
  | 'together'
  | 'fireworks'
  | 'cerebras'
  | 'moonshot'
  | 'meta'
  | 'vercel'
  | 'cohere'
  | 'perplexity'
  | 'lmstudio'
  | 'llamacpp'
  | 'vllm'
  | 'ollama'
  | 'anthropic'
  | 'google'
  | 'minimax'
  | 'zai'
  | 'dashscope'
  | 'huggingface'
  | 'deepinfra'
  | 'sambanova'
  | 'nvidia'
  | 'cloudflare'
  | 'bedrock'
  | 'vertex'
  | 'azure-openai-v1'
  | 'nebius'
  | 'baseten'
  | 'novita'
  | 'siliconflow'
  | 'digitalocean'
  | 'byteplus'
  | 'xiaomi'
  | 'stepfun'
  | 'open-responses'
  | 'openai-compat';

export const PROVIDER_PROFILES: Record<KnownProvider, ProviderProfile> & Record<string, ProviderProfile> = {
  // MiniMax's legacy `max_tokens` counts thinking tokens; `max_completion_tokens` caps the answer.
  minimax: { engine: 'openaiChat', defaultBaseUrl: 'https://api.minimax.io/v1', auth: 'bearer', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: false, unsupportedProbe: true, maxTokensParam: 'max_completion_tokens', supportsUsageInStream: true } },
  zai: { engine: 'openaiChat', defaultBaseUrl: 'https://api.z.ai/api/paas/v4', auth: 'bearer', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: false, unsupportedProbe: true } },
  dashscope: { engine: 'openaiChat', defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', auth: 'bearer', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, unsupportedProbe: true } },
  huggingface: { engine: 'openaiChat', defaultBaseUrl: 'https://router.huggingface.co/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: false } },
  deepinfra: { engine: 'openaiChat', defaultBaseUrl: 'https://api.deepinfra.com/v1/openai', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: true, speeds: PRIORITY_TIERS } },
  sambanova: { engine: 'openaiChat', defaultBaseUrl: 'https://api.sambanova.ai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: false } },
  nvidia: { engine: 'openaiChat', auth: 'bearer', listModelsPath: '/models', capabilities: { ...LOCAL_RUNTIME, embeddable: false }, quirks: { keyOptional: true, preserveAssistantState: true } },
  cloudflare: { engine: 'openaiChat', auth: 'bearer', capabilities: HOSTED_CLOUD, quirks: { responsesStreaming: false, embeddings: true, preserveAssistantState: true, unsupportedProbe: true } },
  bedrock: { engine: 'openaiChat', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, embeddings: false, speeds: PRIORITY_TIERS } },
  vertex: { engine: 'openaiChat', auth: 'bearer', capabilities: HOSTED_CLOUD, quirks: { embeddings: false, unsupportedProbe: true } },
  'azure-openai-v1': { engine: 'openaiChat', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { supportsUsageInStream: true, maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, embeddings: true, promptCache: true, speeds: serviceTiers({ standard: 'default', fast: 'priority' }), endUserParam: 'safety_identifier' } },
  // Nebius Token Factory. No priority tier: `flex` is its only non-default speed.
  nebius: { engine: 'openaiChat', defaultBaseUrl: 'https://api.tokenfactory.nebius.com/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, supportsUsageInStream: true, supportsJsonSchema: true, maxTokensParam: 'max_completion_tokens', speeds: serviceTiers({ flex: 'flex', standard: 'default' }) } },
  // Baseten Model APIs (shared endpoints; dedicated deployments have their own URLs).
  baseten: { engine: 'openaiChat', defaultBaseUrl: 'https://inference.baseten.co/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, supportsUsageInStream: true, supportsJsonSchema: true, embeddings: false } },
  novita: { engine: 'openaiChat', defaultBaseUrl: 'https://api.novita.ai/openai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { supportsUsageInStream: true, supportsJsonSchema: true } },
  // International host; mainland-China keys use https://api.siliconflow.cn/v1.
  siliconflow: { engine: 'openaiChat', defaultBaseUrl: 'https://api.siliconflow.com/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD },
  digitalocean: { engine: 'openaiChat', defaultBaseUrl: 'https://inference.do-ai.run/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { maxTokensParam: 'max_completion_tokens' } },
  // BytePlus ModelArk (ByteDance Seed). Asks for reasoning_content back on later turns.
  byteplus: { engine: 'openaiChat', defaultBaseUrl: 'https://ark.ap-southeast.bytepluses.com/api/v3', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, maxTokensParam: 'max_completion_tokens', embeddings: false } },
  // Xiaomi MiMo. Asks for reasoning_content back in tool loops; json_object only.
  xiaomi: { engine: 'openaiChat', defaultBaseUrl: 'https://api.xiaomimimo.com/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, maxTokensParam: 'max_completion_tokens', embeddings: false } },
  // StepFun international platform.
  stepfun: { engine: 'openaiChat', defaultBaseUrl: 'https://api.stepfun.ai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { supportsJsonSchema: true, embeddings: false } },
  openai: {
    engine: 'openaiChat',
    defaultBaseUrl: 'https://api.openai.com/v1',
    auth: 'bearer',
    listModelsPath: '/models',
    capabilities: HOSTED_CLOUD,
    quirks: { supportsUsageInStream: true, maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, supportsIdempotencyKey: true, promptCache: true, speeds: OPENAI_TIERS, endUserParam: 'safety_identifier' },
  },
  'azure-openai': {
    engine: 'openaiChat',
    auth: 'api-key-header',
    capabilities: HOSTED_CLOUD,
    quirks: { urlTemplate: '{baseUrl}/openai/deployments/{model}/chat/completions?api-version={apiVersion}', apiVersion: '2024-10-21', maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, speeds: serviceTiers({ standard: 'default', fast: 'priority' }) },
  },
  openrouter: {
    engine: 'openaiChat',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    auth: 'bearer',
    defaultHeaders: { 'HTTP-Referer': 'https://github.com/jxburros/AI-Nugget', 'X-Title': 'ai-nugget' },
    listModelsPath: '/models',
    capabilities: HOSTED_CLOUD,
    quirks: { supportsUsageInStream: true, speeds: OPENAI_TIERS },
  },
  // Vercel AI Gateway: one key for many upstream providers, OpenAI-compatible.
  vercel: { engine: 'openaiChat', defaultBaseUrl: 'https://ai-gateway.vercel.sh/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { supportsJsonSchema: true, speeds: VERCEL_SPEEDS } },
  // Groq deprecated `max_tokens`; its json_schema mode refuses streaming, so it stays off.
  groq: { engine: 'openaiChat', defaultBaseUrl: 'https://api.groq.com/openai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { maxTokensParam: 'max_completion_tokens', speeds: serviceTiers({ flex: 'flex', standard: 'on_demand', fast: 'performance' }) } },
  // DeepSeek thinking mode returns 400 on a tool-using history that omits the
  // earlier `reasoning_content`, so assistant turns replay it verbatim.
  deepseek: { engine: 'openaiChat', defaultBaseUrl: 'https://api.deepseek.com/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true } },
  mistral: { engine: 'openaiChat', defaultBaseUrl: 'https://api.mistral.ai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { seedParam: 'random_seed', speeds: serviceTiers({ standard: 'standard_only', fast: 'priority' }) } },
  // Together moved its documented host to api.together.ai (US-only: us-api.together.ai).
  together: { engine: 'openaiChat', defaultBaseUrl: 'https://api.together.ai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true } },
  fireworks: { engine: 'openaiChat', defaultBaseUrl: 'https://api.fireworks.ai/inference/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { preserveAssistantState: true, speeds: PRIORITY_TIERS } },
  cerebras: { engine: 'openaiChat', defaultBaseUrl: 'https://api.cerebras.ai/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD, quirks: { speeds: PRIORITY_TIERS } },
  // Kimi (platform.kimi.ai). Thinking models stream `reasoning_content` and
  // require it echoed back on assistant turns in tool loops, hence
  // preserveAssistantState. Mainland-China keys use https://api.moonshot.cn/v1.
  moonshot: {
    engine: 'openaiChat',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    auth: 'bearer',
    listModelsPath: '/models',
    capabilities: HOSTED_CLOUD,
    quirks: { supportsUsageInStream: true, maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, preserveAssistantState: true },
  },
  // Meta Model API (Muse Spark / Muse Wonder) at dev.meta.ai — OpenAI-compatible
  // Chat Completions and Responses (`protocol: 'responses'`). Muse models always
  // reason: `reasoningEffort: 'none'` is a 400 there.
  meta: {
    engine: 'openaiChat',
    defaultBaseUrl: 'https://api.meta.ai/v1',
    auth: 'bearer',
    listModelsPath: '/models',
    capabilities: HOSTED_CLOUD,
    quirks: { maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, embeddings: false, promptCache: true, speeds: PRIORITY_TIERS, endUserParam: 'safety_identifier' },
  },
  // Cohere's OpenAI-compatible surface lives under /compatibility/v1.
  cohere: { engine: 'openaiChat', defaultBaseUrl: 'https://api.cohere.ai/compatibility/v1', auth: 'bearer', listModelsPath: '/models', capabilities: HOSTED_CLOUD },
  // Perplexity ended Sonar Chat Completions support on 2026-09-27. Since 0.8.0
  // the default is the Orchestrator Chat Completions endpoint, which takes
  // catalog model IDs (`creator/model`). Pre-0.8 behavior: baseUrl
  // `https://api.perplexity.ai`. Agent API: `protocol: 'responses'` with baseUrl
  // `https://api.perplexity.ai/v1`. No documented Orchestrator model listing.
  perplexity: {
    engine: 'openaiChat',
    defaultBaseUrl: 'https://api.perplexity.ai/orchestrator/v1',
    auth: 'bearer',
    capabilities: HOSTED_CLOUD,
    quirks: { supportsUsageInStream: true, maxTokensParam: 'max_completion_tokens', supportsJsonSchema: true, preserveAssistantState: true, speeds: PRIORITY_TIERS },
  },
  lmstudio: {
    engine: 'openaiChat',
    defaultBaseUrl: 'http://localhost:1234/v1',
    auth: 'none',
    listModelsPath: '/models',
    capabilities: LOCAL_RUNTIME,
    quirks: { keyOptional: true },
  },
  llamacpp: {
    engine: 'openaiChat',
    defaultBaseUrl: 'http://localhost:8080/v1',
    auth: 'none',
    listModelsPath: '/models',
    healthPath: '/health',
    capabilities: LOCAL_RUNTIME,
    quirks: { keyOptional: true, modelOptional: true },
  },
  vllm: {
    engine: 'openaiChat',
    defaultBaseUrl: 'http://localhost:8000/v1',
    auth: 'none',
    listModelsPath: '/models',
    capabilities: LOCAL_RUNTIME,
    quirks: { keyOptional: true },
  },
  ollama: {
    engine: 'ollama',
    defaultBaseUrl: 'http://localhost:11434',
    auth: 'none',
    listModelsPath: '/api/tags',
    // Ollama's `format: 'json'` is engine-enforced (reliable regardless of
    // model); its `tools` field is honored only by models trained for tool
    // use, so nativeTools stays conservative like the other local runtimes.
    capabilities: { ...LOCAL_RUNTIME, jsonMode: true },
    quirks: { keyOptional: true },
  },
  anthropic: {
    engine: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com',
    auth: 'x-api-key',
    defaultHeaders: { 'anthropic-version': '2023-06-01' },
    capabilities: HOSTED_CLOUD,
    quirks: { maxTokensRequired: true },
  },
  google: {
    engine: 'google',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    auth: 'x-goog-api-key',
    capabilities: HOSTED_CLOUD,
  },
  // Any server implementing the Open Responses specification (openresponses.org):
  // the Responses wire format by default, at `{baseUrl}/responses`. Point
  // baseUrl at the server's `/v1` (e.g. `http://localhost:11434/v1`).
  'open-responses': {
    engine: 'openaiChat',
    auth: 'bearer',
    listModelsPath: '/models',
    defaultProtocol: 'responses',
    capabilities: LOCAL_RUNTIME,
    quirks: { keyOptional: true, embeddings: false },
  },
  'openai-compat': {
    engine: 'openaiChat',
    auth: 'bearer',
    listModelsPath: '/models',
    // Unknown endpoint — usually pointed at a local/self-hosted server, so
    // assume the conservative local-runtime defaults rather than the hosted-cloud ones.
    capabilities: LOCAL_RUNTIME,
    // Most servers reached through this escape hatch (JX Runtime and other
    // local OpenAI-compatible runtimes) don't require a key at all; keep
    // `auth: 'bearer'` for the ones that do (a key is only sent if provided).
    quirks: { keyOptional: true },
  },
};

export function profileFor(provider: string, baseUrl?: string): ProviderProfile {
  if (provider === 'bedrock' && baseUrl && /^https?:\/\/bedrock-runtime\./i.test(baseUrl)) {
    const profile = PROVIDER_PROFILES.bedrock!;
    return { ...profile, listModelsPath: undefined, quirks: { ...profile.quirks, unsupportedProbe: true } };
  }
  return Object.hasOwn(PROVIDER_PROFILES, provider) ? PROVIDER_PROFILES[provider]! : {
    ...PROVIDER_PROFILES['openai-compat']!,
    defaultBaseUrl: baseUrl,
  };
}

export function applyAuth(profile: ProviderProfile, apiKey: string | null, headers: Record<string, string>): Record<string, string> {
  const next = { ...profile.defaultHeaders, ...headers };
  if (!apiKey) return next;
  const authName = profile.auth === 'bearer' ? 'authorization' : profile.auth === 'api-key-header' ? 'api-key' : profile.auth;
  for (const name of Object.keys(next)) if (name.toLowerCase() === authName) delete next[name];
  if (profile.auth === 'bearer') next.authorization = `Bearer ${apiKey}`;
  else if (profile.auth === 'x-api-key') next['x-api-key'] = apiKey;
  else if (profile.auth === 'x-goog-api-key') next['x-goog-api-key'] = apiKey;
  else if (profile.auth === 'api-key-header') next['api-key'] = apiKey;
  return next;
}
