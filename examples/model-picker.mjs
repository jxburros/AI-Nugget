// Fetch catalogs only for server-configured connections. No inference unless
// the caller explicitly selects a listed model. Never choose a paid fallback.
// node examples/model-picker.mjs [connection-id model-id]
import { AIHandler, envKeySource } from '../dist/index.js';

const handler = new AIHandler({ keySource: envKeySource() });

const CONNECTIONS = [
  { id: 'local-ollama', provider: 'ollama', keyRef: { kind: 'none' } },
  { id: 'openai', provider: 'openai', keyRef: { kind: 'env', name: 'OPENAI_API_KEY' } },
  { id: 'anthropic', provider: 'anthropic', keyRef: { kind: 'env', name: 'ANTHROPIC_API_KEY' } },
  { id: 'google', provider: 'google', keyRef: { kind: 'env', name: 'GOOGLE_API_KEY' } },
].filter((conn) => conn.keyRef.kind === 'none' || !!process.env[conn.keyRef.name]);

const [selected, model] = process.argv.slice(2);
let connection;
for (const candidate of CONNECTIONS) {
  try {
    const models = await handler.listModels(candidate, { details: false, signal: AbortSignal.timeout(10_000) });
    console.log(candidate.id, models.map(m => m.id));
    if (candidate.id === selected && models.some(m => m.id === model)) connection = candidate;
  } catch (error) {
    console.error(candidate.id, error.kind, error.message);
  }
}

if (!selected) process.exit(0);
if (!connection) throw new Error('Choose a listed connection and model');
for await (const event of handler.stream(connection, {
  model,
  messages: [{ role: 'user', content: 'In one sentence, what makes a model picker "model-agnostic"?' }],
})) {
  if (event.type === 'delta') process.stdout.write(event.text);
  if (event.type === 'done') console.log('\n\nusage:', event.result.usage);
  if (event.type === 'error') console.error('error:', event.error.message);
}
