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
  if (process.argv.includes('--browser')) await verifyBrowser();
  console.log('Steel Chat demo OK');
} finally {
  server.close();
  await mock.close();
}


async function verifyBrowser() {
  const { chromium } = await import('playwright');
  const { existsSync } = await import('node:fs');
  const path = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('.message.assistant').waitFor();
    assert.equal(await page.locator('#model-select').inputValue(), 'mock-model');
    const send = page.locator('button[type="submit"]');
    await page.locator('#message-input').fill('Fixture question');
    await send.click();
    await page.getByText(mock.expectedReply, { exact: false }).waitFor();

    // A provider switch must never forward earlier conversation history.
    await page.locator('#connection-select').dispatchEvent('change');
    assert.equal(await page.locator('.message.user').count(), 0);
    await page.route('**/api/chat', route => route.abort());
    await page.locator('#message-input').fill('Offline');
    await send.click();
    await page.getByText('The line jammed:', { exact: false }).waitFor();
    assert.ok(await send.isEnabled());
    await page.locator('#clear-button').click();
    assert.equal(await page.locator('.message').count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
