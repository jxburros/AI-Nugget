import type { ListModelsOptions, ChatRequest, ChatResult, EmbedRequest, EmbedResult, ModelInfo, ProviderAdapter, ResolvedConnection, StreamEvent } from '../../types.js';
export declare class OllamaAdapter implements ProviderAdapter {
    readonly provider: string;
    constructor(provider: string);
    chat(conn: ResolvedConnection, req: ChatRequest): Promise<ChatResult>;
    stream(conn: ResolvedConnection, req: ChatRequest): AsyncIterable<StreamEvent>;
    health(conn: ResolvedConnection): Promise<{
        ok: boolean;
    }>;
    listModels(conn: ResolvedConnection, options?: ListModelsOptions): Promise<ModelInfo[]>;
    embed(conn: ResolvedConnection, req: EmbedRequest): Promise<EmbedResult>;
    private showModel;
}
//# sourceMappingURL=ollama.d.ts.map