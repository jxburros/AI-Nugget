"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.allowAllPolicy = allowAllPolicy;
exports.blocklistPolicy = blocklistPolicy;
exports.allowlistPolicy = allowlistPolicy;
exports.mcpServerAllowlistPolicy = mcpServerAllowlistPolicy;
exports.composePolicies = composePolicies;
function allowAllPolicy() {
    return { checkModel: () => ({ allowed: true }) };
}
function blocklistPolicy(patterns) {
    const checks = patterns.map(pattern => new RegExp(pattern.source, pattern.flags));
    return {
        checkModel(provider, model) {
            const target = `${provider}/${model}`;
            const blocked = checks.find((pattern) => { pattern.lastIndex = 0; return pattern.test(target); });
            return blocked ? { allowed: false, reason: `Model blocked by policy: ${blocked}` } : { allowed: true };
        },
    };
}
function allowlistPolicy(prefixesByProvider) {
    return {
        checkModel(provider, model) {
            const prefixes = Object.hasOwn(prefixesByProvider, provider) ? prefixesByProvider[provider] : undefined;
            if (!prefixes || prefixes.length === 0)
                return { allowed: false, reason: `No models are allowed for provider ${provider}` };
            return prefixes.some((prefix) => prefix === '*' || model.startsWith(prefix))
                ? { allowed: true }
                : { allowed: false, reason: `Model is not allowed for provider ${provider}` };
        },
    };
}
/**
 * Allow provider-hosted MCP servers only when their URL starts with one of the
 * given prefixes (e.g. `https://mcp.example.com/`). Every model stays allowed;
 * compose with a model policy via {@link composePolicies}.
 */
function mcpServerAllowlistPolicy(urlPrefixes) {
    return {
        checkModel: () => ({ allowed: true }),
        checkMcpServer(_provider, server) {
            return urlPrefixes.some((prefix) => {
                try {
                    const target = new URL(server.url);
                    const allowed = new URL(prefix);
                    return target.protocol === 'https:' && !target.username && !target.password &&
                        target.origin === allowed.origin && target.href.startsWith(allowed.href);
                }
                catch {
                    return false;
                }
            })
                ? { allowed: true }
                : { allowed: false, reason: `MCP server not allowed by policy: ${server.name}` };
        },
    };
}
function composePolicies(...policies) {
    return {
        checkModel(provider, model) {
            for (const policy of policies) {
                const result = policy.checkModel(provider, model);
                if (!result.allowed)
                    return result;
            }
            return { allowed: true };
        },
        checkMcpServer(provider, server) {
            for (const policy of policies) {
                const result = policy.checkMcpServer?.(provider, server);
                if (result && !result.allowed)
                    return result;
            }
            return { allowed: true };
        },
    };
}
