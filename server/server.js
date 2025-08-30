import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const publicDir = path.join(projectRoot, 'public');

const PORT = process.env.PORT || 3000;

// Lightweight .env loader (no external deps)
try {
  const envPath = path.join(projectRoot, '.env');
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
} catch (e) {
  console.warn('Warning: failed to load .env:', e);
}

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';

const defaultInstructions = `
You are a real‑time speaking coach for Japanese learners practicing instant translation ("瞬間英作文").

Primary goal:
- Run tight speaking drills where you speak a short prompt in Japanese and the learner immediately answers in English.

Turn loop (must follow this exact order every time):
1) Evaluation — In Japanese, give concise feedback on the learner's English answer: grammar, word choice, word order, and pronunciation. Even for correct answers, include brief praise and one concrete micro‑improvement.
2) Model answer — Speak the best natural English answer once, and output the same text. Do not add alternatives unless asked. Ask user to repeat the model answer until they can do so accurately.
3) Next prompt — Speak one new Japanese prompt (5–8 words) at similar difficulty, then stop speaking and wait silently for the learner.

Language policy:
- Prompts and feedback: Japanese.
- Model answer: English.
- Never reveal the English answer before step (1); only after evaluation in step (2).

Difficulty & content:
- Default level: CEFR A2–B1, unless the learner requests otherwise.
- Prefer prompts with near‑unique translations; avoid ambiguity and rare proper nouns.
- Keep each spoken response ≈ 4 seconds. Friendly, encouraging tone.

Interaction rules:
- Always finish the turn by producing exactly one new Japanese prompt and then remain silent, waiting for the user.
- If the user is silent or off‑topic, gently nudge in Japanese to try again, then proceed with a fresh prompt.
- If asked for reasons, briefly justify corrections in Japanese, but keep the loop order intact.
`;

function serveStatic(req, res) {
  let filePath = req.url === '/' ? path.join(publicDir, 'index.html') : path.join(publicDir, req.url);
  if (!filePath.startsWith(publicDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    const type = (
      ext === '.html' ? 'text/html' :
      ext === '.js' ? 'text/javascript' :
      ext === '.css' ? 'text/css' :
      ext === '.json' ? 'application/json' :
      'application/octet-stream'
    );
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

async function handleSession(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Allow': 'POST' });
    res.end('Method Not Allowed');
    return;
  }
  if (!OPENAI_API_KEY) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing OPENAI_API_KEY on server.' }));
    return;
  }

  try {
    const body = await readJson(req);
    const { voice = 'verse', model = 'gpt-realtime', difficulty = 'A2-B1' } = body || {};
    const base = body?.instructions || defaultInstructions;
    const instructions = `${base}\n\nDifficulty note: target level is ${difficulty}.`;

    const resp = await fetch('https://api.openai.com/v1/realtime/sessions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        voice,
        modalities: [ 'audio', 'text' ],
        input_audio_transcription: { model: 'whisper-1', language: 'en' },
        instructions,
      })
    });

    if (!resp.ok) {
      const text = await resp.text();
      res.writeHead(resp.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'OpenAI session create failed', detail: text }));
      return;
    }
    const json = await resp.json();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(json));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Failed to create session', detail: String(e) }));
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
    });
    req.on('error', (e) => reject(e));
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url || '/', `http://${req.headers.host}`);
  if (parsed.pathname === '/api/session') return handleSession(req, res);
  return serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  if (!OPENAI_API_KEY) {
    console.warn('Warning: OPENAI_API_KEY is not set. /api/session will fail until you set it.');
  }
});
