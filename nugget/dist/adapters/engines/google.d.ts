import type { ListModelsOptions, ChatRequest, ChatResult, ModelInfo, ProviderAdapter, ResolvedConnection, StreamEvent } from '../../types.js';
export declare class GoogleAdapter implements ProviderAdapter {
    readonly provider: string;
    constructor(provider: string);
    chat(conn: ResolvedConnection, req: ChatRequest): Promise<ChatResult>;
    stream(conn: ResolvedConnection, req: ChatRequest): AsyncIterable<StreamEvent>;
    /** Probe just the first page. */
    health(conn: ResolvedConnection): Promise<{
        ok: boolean;
        detail?: string;
    }>;
    /**
     * Lists models from Google's `/v1beta/models`. Strips the `models/` name
     * prefix, and maps `inputTokenLimit` → `contextWindow` and
     * `supportedGenerationMethods` → `capabilities`.
     */
    listModels(conn: ResolvedConnection, options?: ListModelsOptions): Promise<ModelInfo[]>;
}
//# sourceMappingURL=google.d.ts.map