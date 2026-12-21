import { AIError } from './errors.js';
import { profileFor, PROVIDER_PROFILES } from './adapters/profiles.js';
import type { Connection } from './types.js';
import { globalEnv } from './util.js';

export interface EnvConnectionOptions {
  /** Require an explicit provider, model and (for hosted providers) key variable. */
  strict?: boolean;
  /** Read from this env-like object instead of the process/global environment. */
  env?: Record<string, string | undefined>;
  /** Connection id. Defaults to `'app'`. */
  id?: string;
  /** Env var names to read (override if an app already uses different names). */
  providerVar?: string;
  modelVar?: string;
  keyEnvVar?: string;
  baseUrlVar?: string;
  /** Fallbacks used when the corresponding env var is unset. */
  defaultProvider?: string;
  defaultModel?: string;
  defaultKeyEnv?: string;
}

export interface EnvConnection {
  connection: Connection;
  model: string;
}

/**
 * Resolves a server-side `Connection` plus a default `model` from app-owned
 * env vars (`AI_PROVIDER`, `AI_MODEL`, `AI_KEY_ENV`, `AI_BASE_URL` unless
 * overridden). This only collapses the config-reading boilerplate that was
 * being hand-rolled the same way in every small server app; it does not add
 * policy. `provider`/`baseUrl` still come from the server's own environment,
 * never from client input, and the returned `keyRef` still resolves through
 * `KeySource` at call time like any other `Connection`.
 */
export function envConnection(options: EnvConnectionOptions = {}): EnvConnection {
  const env = options.env ?? globalEnv();
  const required = (name: string, fallback: string): string => {
    if (options.strict) throw new AIError(`Missing configuration: ${name}`, { kind: 'invalid_request' });
    return fallback;
  };
  const providerVar = options.providerVar ?? 'AI_PROVIDER';
  const modelVar = options.modelVar ?? 'AI_MODEL';
  const keyVar = options.keyEnvVar ?? 'AI_KEY_ENV';
  const provider = env[providerVar]?.trim() || options.defaultProvider?.trim() || required(providerVar, 'openai');
  const model = env[modelVar]?.trim() || options.defaultModel?.trim() || required(modelVar, 'gpt-4o-mini');
  const baseUrl = env[options.baseUrlVar ?? 'AI_BASE_URL']?.trim();
  if (options.strict && (!Object.hasOwn(PROVIDER_PROFILES, provider) || (!baseUrl && !profileFor(provider).defaultBaseUrl))) {
    throw new AIError('Use a known provider and supply its required base URL', { kind: 'invalid_request' });
  }
  const profile = profileFor(provider, baseUrl);
  const optional = profile.quirks?.keyOptional;
  if (baseUrl && !optional && !env[keyVar]?.trim() && !options.defaultKeyEnv?.trim() &&
      baseUrl.replace(/\/+$/, '') !== profile.defaultBaseUrl) {
    throw new AIError(`Set ${keyVar} explicitly for a custom endpoint`, { kind: 'invalid_request' });
  }
  // A provider switch must never send the default OpenAI credential elsewhere.
  const keyEnvName = env[keyVar]?.trim() || options.defaultKeyEnv?.trim() ||
    (optional ? undefined : required(keyVar, provider.toUpperCase().replace(/-/g, '_') + '_API_KEY'));

  const connection: Connection = {
    id: options.id ?? 'app',
    provider,
    keyRef: keyEnvName ? { kind: 'env', name: keyEnvName } : { kind: 'none' },
    ...(baseUrl ? { baseUrl } : {}),
  };
  return { connection, model };
}
