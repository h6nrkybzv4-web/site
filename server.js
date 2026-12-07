const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { setupRealtime } = require('./lib/realtime');

const { ADMIN_USER = 'admin', ADMIN_PASSWORD, SESSION_SECRET, NODE_ENV } = process.env;
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'questions.json');
const isProd = NODE_ENV === 'production';

if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8 || !SESSION_SECRET) {
  console.error('Set ADMIN_PASSWORD (8+ characters) and SESSION_SECRET. See .env.example.');
  process.exit(1);
}
const passwordHash = bcrypt.hashSync(ADMIN_PASSWORD, 12);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// --- question storage (JSON file) ---
function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { return []; }
}
function save(questions) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(questions, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
// Song clips come from Apple's free 30-second iTunes previews.
const isAppleUrl = (u, hosts) => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && hosts.some((h) => url.hostname === h || url.hostname.endsWith('.' + h));
  } catch { return false; }
};
function cleanAudio(a) {
  if (a == null || a === '') return null;
  if (typeof a !== 'object') return false;
  const out = {
    url: String(a.url ?? ''),
    title: String(a.title ?? '').trim().slice(0, 200),
    artist: String(a.artist ?? '').trim().slice(0, 200),
    artwork: String(a.artwork ?? ''),
  };
  if (out.url.length > 600 || !isAppleUrl(out.url, ['apple.com', 'mzstatic.com'])) return false;
  if (out.artwork && (out.artwork.length > 600 || !isAppleUrl(out.artwork, ['mzstatic.com']))) out.artwork = '';
  return out;
}

function clean(b = {}) {
  const text = String(b.text ?? '').trim();
  const answers = Array.isArray(b.answers) ? b.answers.map((a) => String(a ?? '').trim()) : [];
  const correct = Number(b.correct);
  const seconds = Number(b.seconds);
  if (!text || text.length > 200) return null;
  if (answers.length !== 4 || answers.some((a) => !a || a.length > 100)) return null;
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) return null;
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 120) return null;
  const audio = cleanAudio(b.audio);
  if (audio === false) return null;
  return audio ? { text, answers, correct, seconds, audio } : { text, answers, correct, seconds };
}

// --- app setup ---
const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      // allow the page to open a WebSocket back to this same host
      connectSrc: ["'self'", (req) => `wss://${req.headers.host}`, (req) => `ws://${req.headers.host}`],
      // song previews and album covers from Apple (iTunes)
      mediaSrc: ["'self'", 'data:', 'https://*.apple.com', 'https://*.mzstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://*.mzstatic.com'], // blob: = selfie preview on the phone
    },
  },
}));
app.use((req, res, next) => { res.set('X-Robots-Tag', 'noindex, nofollow'); next(); });
app.use(express.json({ limit: '50kb' }));
const sessionParser = session({
  name: 'sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 8 * 60 * 60 * 1000 },
});
app.use(sessionParser);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});
const requireJson = (req, res, next) =>
  req.is('application/json') ? next() : res.status(415).json({ error: 'JSON required' });
const requireAuth = (req, res, next) =>
  req.session.admin ? next() : res.status(401).json({ error: 'Not logged in' });

// --- auth ---
app.post('/api/login', loginLimiter, requireJson, async (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const okUser = safeEqual(username, ADMIN_USER);
  const okPass = await bcrypt.compare(String(password), passwordHash);
  if (!(okUser && okPass)) return res.status(401).json({ error: 'Wrong username or password' });
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Server error' });
    req.session.admin = true;
    res.json({ ok: true });
  });
});
app.get('/api/me', (req, res) => res.json({ admin: !!req.session.admin }));
app.post('/api/logout', (req, res) => {
  req.session.destroy(() => { res.clearCookie('sid'); res.json({ ok: true }); });
});

// --- questions (admin only) ---
app.get('/api/questions', requireAuth, (req, res) => res.json(load()));
app.post('/api/questions', requireAuth, requireJson, (req, res) => {
  const q = clean(req.body);
  if (!q) return res.status(400).json({ error: 'Check the question, 4 answers, correct answer, and time limit.' });
  const item = { id: crypto.randomUUID(), ...q };
  const all = load(); all.push(item); save(all);
  res.status(201).json(item);
});
app.put('/api/questions/:id', requireAuth, requireJson, (req, res) => {
  const q = clean(req.body);
  if (!q) return res.status(400).json({ error: 'Check the question, 4 answers, correct answer, and time limit.' });
  const all = load();
  const i = all.findIndex((x) => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Question not found' });
  all[i] = { id: all[i].id, ...q }; save(all);
  res.json(all[i]);
});
app.delete('/api/questions/:id', requireAuth, (req, res) => {
  const all = load();
  const next = all.filter((x) => x.id !== req.params.id);
  if (next.length === all.length) return res.status(404).json({ error: 'Question not found' });
  save(next);
  res.json({ ok: true });
});

// --- song search for sound questions (admin only) ---
// Uses Apple's public iTunes Search API: free, no key, 30-second previews.
app.get('/api/music/search', requireAuth, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json([]);
  try {
    const url = 'https://itunes.apple.com/search?media=music&entity=song&limit=12&term=' + encodeURIComponent(q);
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('iTunes ' + r.status);
    const data = await r.json();
    const songs = (data.results || [])
      .map((t) => cleanAudio({
        url: t.previewUrl,
        title: t.trackName,
        artist: t.artistName,
        artwork: String(t.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
      }))
      .filter(Boolean);
    res.json(songs);
  } catch (err) {
    console.error('Song search failed:', err.message);
    res.status(502).json({ error: 'Song search is not available right now. Try again in a moment.' });
  }
});

// --- pages ---
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'views', 'home.html')));
app.get('/admin', (req, res) =>
  req.session.admin ? res.sendFile(path.join(__dirname, 'views', 'admin.html')) : res.redirect('/login'));
app.get('/login', (req, res) =>
  req.session.admin ? res.redirect('/admin') : res.sendFile(path.join(__dirname, 'views', 'login.html')));
app.get('/host', (req, res) =>
  req.session.admin ? res.sendFile(path.join(__dirname, 'views', 'host.html')) : res.redirect('/login'));
app.get('/screen', (req, res) => res.sendFile(path.join(__dirname, 'views', 'screen.html')));
app.get('/join', (req, res) => res.sendFile(path.join(__dirname, 'views', 'play.html')));
app.use(express.static(path.join(__dirname, 'public')));

// --- live game (WebSockets) ---
const server = http.createServer(app);
setupRealtime({ app, server, sessionParser, requireAuth, loadQuestions: load });

server.listen(PORT, () => console.log(`Quiz app running on port ${PORT}`));
