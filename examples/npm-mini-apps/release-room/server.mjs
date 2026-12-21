import express from 'express';
import { fileURLToPath } from 'node:url';
import { AIError, AIHandler, envConnection, envKeySource, profileFor, extractJsonWithSchema, requireNumber, requireOptionalString, requireString } from '@jxburros/ai-nugget';
import { statusForError, messageForError } from './ai-error-map.mjs';

const app = express();
const port = process.env.PORT || 3032;
const handler = new AIHandler({ keySource: envKeySource() });
// Remain safe with the older 0.8.0 envConnection defaults on npm.
const provider = process.env.AI_PROVIDER?.trim() || 'openai';
const anonymous = !process.env.AI_KEY_ENV?.trim() && profileFor(provider).quirks?.keyOptional;
if (!anonymous && process.env.AI_BASE_URL?.trim() && !process.env.AI_KEY_ENV?.trim()) {
  throw new Error('Set AI_KEY_ENV explicitly for a custom hosted endpoint');
}
const { connection, model } = envConnection({
  id: 'release-room',
  defaultKeyEnv: provider.toUpperCase().replace(/-/g, '_') + '_API_KEY',
});
if (anonymous) connection.keyRef = { kind: 'none' };

app.use(express.json());
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url))));

function parseTask(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a task object');
  return {
    title: requireString(raw, 'title'),
    detail: requireString(raw, 'detail'),
    minutes: requireNumber(raw, 'minutes'),
  };
}

function parseSprint(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected a JSON object');
  const tasks = raw.tasks;
  if (!Array.isArray(tasks) || tasks.length !== 3) throw new Error('Expected exactly three tasks');
  return {
    headline: requireString(raw, 'headline'),
    whyNow: requireString(raw, 'whyNow'),
    tasks: tasks.map(parseTask),
    parkingLot: requireOptionalString(raw, 'parkingLot') ?? '',
  };
}

app.post('/api/sprint', async (req, res) => {
  try {
    const result = await handler.chat(connection, {
      model,
      messages: [
        { role: 'system', content: 'Return only JSON containing headline, whyNow, tasks (exactly three objects with title, detail, minutes), and parkingLot. Turn the task dump into a realistic short sprint.' },
        { role: 'user', content: String(req.body.goals || '').slice(0, 4000) },
      ],
    });
    // extractJsonWithSchema recovers JSON from surrounding prose/fences and
    // enforces the exactly-three-tasks / numeric-minutes shape the UI relies
    // on, throwing a typed AIError('invalid_response') on any mismatch.
    res.json(extractJsonWithSchema(result.text, parseSprint));
  } catch (error) {
    const kind = error instanceof AIError ? error.kind : undefined;
    console.error('[release-room] /api/sprint failed', kind ?? 'unknown', error.message);
    res.status(statusForError(kind)).json({ error: messageForError(kind) });
  }
});

app.listen(port, () => console.log('http://localhost:' + port));
