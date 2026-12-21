import assert from 'node:assert/strict';
import { startMockProvider } from '../integrations/mock-provider.mjs';

// Only use the local fixture, even on a machine with hosted credentials.
for (const name of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY']) delete process.env[name];
const mock = await startMockProvider();
process.env.AI_LOCAL_BASE_URL = mock.url;
const { server } = await import('./server.mjs');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
const chat = body => fetch(base + '/api/chat', { method: 'POST', body });
try {
  const { connections } = await (await fetch(base + '/api/meta')).json();
  assert.equal(connections.length, 1);
  assert.equal(connections[0].defaultModel, 'mock-model');
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/server.mjs')).status, 404);
  assert.equal((await chat('invalid')).status, 400);
  assert.equal((await chat('x'.repeat(130_000))).status, 413);
  const messages = [{ role: 'user', content: 'Hi!' }];
  assert.equal((await chat(JSON.stringify({ model: 'unlisted', messages }))).status, 400);
  const answer = await (await chat(JSON.stringify({ messages }))).json();
  assert.ok(answer.reply.startsWith(mock.expectedReply));
  console.log('Steel Chat demo OK');
} finally {
  server.close();
  await mock.close();
}
