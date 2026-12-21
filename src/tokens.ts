import type { Usage } from './types.js';

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function estimatedUsage(inputText: string, outputText: string): Usage {
  return {
    inputTokens: estimateTokens(inputText),
    outputTokens: estimateTokens(outputText),
    estimated: true,
  };
}

export function mergeUsage(a: Usage, b: Usage): Usage {
  const usage: Usage = { estimated: a.estimated || b.estimated };
  for (const key of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens'] as const) {
    if (a[key] !== undefined || b[key] !== undefined) usage[key] = (a[key] ?? 0) + (b[key] ?? 0);
  }
  return usage;
}
