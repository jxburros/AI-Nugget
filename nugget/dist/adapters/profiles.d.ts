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
/**
 * The provider keys that have a profile in {@link PROVIDER_PROFILES}. Used to
 * type `Connection.provider` so IDEs autocomplete valid names and typos are a
 * compile error rather than a silent fall-through to `openai-compat`.
 */
export type KnownProvider = 'openai' | 'azure-openai' | 'openrouter' | 'groq' | 'deepseek' | 'mistral' | 'together' | 'fireworks' | 'cerebras' | 'moonshot' | 'meta' | 'vercel' | 'cohere' | 'perplexity' | 'lmstudio' | 'llamacpp' | 'vllm' | 'ollama' | 'anthropic' | 'google' | 'minimax' | 'zai' | 'dashscope' | 'huggingface' | 'deepinfra' | 'sambanova' | 'nvidia' | 'cloudflare' | 'bedrock' | 'vertex' | 'azure-openai-v1' | 'nebius' | 'baseten' | 'novita' | 'siliconflow' | 'digitalocean' | 'byteplus' | 'xiaomi' | 'stepfun' | 'open-responses' | 'openai-compat';
export declare const PROVIDER_PROFILES: Record<KnownProvider, ProviderProfile> & Record<string, ProviderProfile>;
export declare function profileFor(provider: string, baseUrl?: string): ProviderProfile;
export declare function applyAuth(profile: ProviderProfile, apiKey: string | null, headers: Record<string, string>): Record<string, string>;
//# sourceMappingURL=profiles.d.ts.map