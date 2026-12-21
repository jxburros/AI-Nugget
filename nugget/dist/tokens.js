export function estimateTokens(text) {
    return Math.ceil(text.length / 4);
}
export function estimatedUsage(inputText, outputText) {
    return {
        inputTokens: estimateTokens(inputText),
        outputTokens: estimateTokens(outputText),
        estimated: true,
    };
}
export function mergeUsage(a, b) {
    const usage = { estimated: a.estimated || b.estimated };
    for (const key of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens']) {
        if (a[key] !== undefined || b[key] !== undefined)
            usage[key] = (a[key] ?? 0) + (b[key] ?? 0);
    }
    return usage;
}
//# sourceMappingURL=tokens.js.map