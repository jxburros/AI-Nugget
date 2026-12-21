"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.estimateTokens = estimateTokens;
exports.estimatedUsage = estimatedUsage;
exports.mergeUsage = mergeUsage;
function estimateTokens(text) {
    return Math.ceil(text.length / 4);
}
function estimatedUsage(inputText, outputText) {
    return {
        inputTokens: estimateTokens(inputText),
        outputTokens: estimateTokens(outputText),
        estimated: true,
    };
}
function mergeUsage(a, b) {
    const usage = { estimated: a.estimated || b.estimated };
    for (const key of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'reasoningTokens']) {
        if (a[key] !== undefined || b[key] !== undefined)
            usage[key] = (a[key] ?? 0) + (b[key] ?? 0);
    }
    return usage;
}
