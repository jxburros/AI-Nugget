"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.envConnection = envConnection;
const errors_js_1 = require("./errors.js");
const profiles_js_1 = require("./adapters/profiles.js");
const util_js_1 = require("./util.js");
/**
 * Resolves a server-side `Connection` plus a default `model` from app-owned
 * env vars (`AI_PROVIDER`, `AI_MODEL`, `AI_KEY_ENV`, `AI_BASE_URL` unless
 * overridden). This only collapses the config-reading boilerplate that was
 * being hand-rolled the same way in every small server app; it does not add
 * policy. `provider`/`baseUrl` still come from the server's own environment,
 * never from client input, and the returned `keyRef` still resolves through
 * `KeySource` at call time like any other `Connection`.
 */
function envConnection(options = {}) {
    const env = options.env ?? (0, util_js_1.globalEnv)();
    const required = (name, fallback) => {
        if (options.strict)
            throw new errors_js_1.AIError(`Missing configuration: ${name}`, { kind: 'invalid_request' });
        return fallback;
    };
    const providerVar = options.providerVar ?? 'AI_PROVIDER';
    const modelVar = options.modelVar ?? 'AI_MODEL';
    const keyVar = options.keyEnvVar ?? 'AI_KEY_ENV';
    const provider = env[providerVar]?.trim() || options.defaultProvider?.trim() || required(providerVar, 'openai');
    const model = env[modelVar]?.trim() || options.defaultModel?.trim() || required(modelVar, 'gpt-4o-mini');
    const baseUrl = env[options.baseUrlVar ?? 'AI_BASE_URL']?.trim();
    if (options.strict && (!Object.hasOwn(profiles_js_1.PROVIDER_PROFILES, provider) || (!baseUrl && !(0, profiles_js_1.profileFor)(provider).defaultBaseUrl))) {
        throw new errors_js_1.AIError('Use a known provider and supply its required base URL', { kind: 'invalid_request' });
    }
    const profile = (0, profiles_js_1.profileFor)(provider, baseUrl);
    const optional = profile.quirks?.keyOptional;
    if (baseUrl && !optional && !env[keyVar]?.trim() && !options.defaultKeyEnv?.trim() &&
        baseUrl.replace(/\/+$/, '') !== profile.defaultBaseUrl) {
        throw new errors_js_1.AIError(`Set ${keyVar} explicitly for a custom endpoint`, { kind: 'invalid_request' });
    }
    // A provider switch must never send the default OpenAI credential elsewhere.
    const keyEnvName = env[keyVar]?.trim() || options.defaultKeyEnv?.trim() ||
        (optional ? undefined : required(keyVar, provider.toUpperCase().replace(/-/g, '_') + '_API_KEY'));
    const connection = {
        id: options.id ?? 'app',
        provider,
        keyRef: keyEnvName ? { kind: 'env', name: keyEnvName } : { kind: 'none' },
        ...(baseUrl ? { baseUrl } : {}),
    };
    return { connection, model };
}
