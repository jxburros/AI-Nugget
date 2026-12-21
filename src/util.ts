import type { ChatMessage } from './types.js';

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function promptChars(messages: ChatMessage[]): number {
  return messages.reduce((sum, message) => {
    if (typeof message.content === 'string') return sum + message.content.length;
    return sum + message.content.reduce((partSum, part) => partSum + (part.text?.length ?? 0) + (part.imageBase64?.length ?? 0) + (part.dataBase64?.length ?? 0), 0);
  }, 0);
}

export function textFromMessages(messages: ChatMessage[]): string {
  return messages.map((message) => {
    if (typeof message.content === 'string') return message.content;
    return message.content.map((part) => part.text ?? '').join('');
  }).join('\n');
}

export function globalEnv(): Record<string, string | undefined> {
  const maybeProcess = globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } };
  return maybeProcess.process?.env ?? {};
}

/**
 * Merges app-supplied {@link ChatRequest.providerOptions} into a provider
 * request body: shallow at the top level, and one level deep for each key in
 * `nestedKeys` where both sides are plain objects (Ollama `options`, Google
 * `generationConfig`). Values in `providerOptions` win on collision.
 */
export function applyProviderOptions(
  body: Record<string, unknown>,
  providerOptions: Record<string, unknown> | undefined,
  nestedKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!providerOptions) return body;
  const merged: Record<string, unknown> = { ...body };
  for (const [key, value] of Object.entries(providerOptions)) {
    const base = asRecord(merged[key]);
    if (nestedKeys.includes(key) && base && asRecord(value)) {
      merged[key] = { ...base, ...(value as Record<string, unknown>) };
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

/** Joins a base URL and path without producing a double slash, even if `base` ends with `/`. */
export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/**
 * Runs `fn` over `items` with at most `limit` in flight at once, preserving
 * input order in the returned array. Used to probe many local models
 * concurrently without opening an unbounded number of sockets.
 */
export async function mapWithConcurrency<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const timer = setTimeout(() => {
      settled = true;
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('Sleep aborted', 'AbortError'));
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

/**
 * Token budgets behind the {@link ReasoningEffort} tiers for providers that
 * express effort as a thinking-token budget (Anthropic `budget_tokens`, Google
 * `thinkingBudget`). `'none'` is 0. Deliberately conservative: they are floors
 * a model may stop under, not ceilings it fills.
 */
export const REASONING_BUDGET_TOKENS: Record<'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max', number> = {
  none: 0,
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  // 32 768 is the largest budget Gemini 2.5 Pro accepts.
  max: 32768,
};

/**
 * Internal field carrying a handler-resolved MCP token to an engine. Not part
 * of the public contract: callers supply `McpServer.authorization` (a KeyRef).
 */
export const MCP_TOKEN = Symbol('resolved MCP authorization');

/** The handler-resolved token for a provider-hosted MCP server, if any. */
export function mcpToken(server: object): string | undefined {
  const value = (server as Record<symbol, unknown>)[MCP_TOKEN];
  return typeof value === 'string' ? value : undefined;
}
