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
function clean(b = {}) {
  const text = String(b.text ?? '').trim();
  const answers = Array.isArray(b.answers) ? b.answers.map((a) => String(a ?? '').trim()) : [];
  const correct = Number(b.correct);
  const seconds = Number(b.seconds);
  if (!text || text.length > 200) return null;
  if (answers.length !== 4 || answers.some((a) => !a || a.length > 100)) return null;
  if (!Number.isInteger(correct) || correct < 0 || correct > 3) return null;
  if (!Number.isInteger(seconds) || seconds < 5 || seconds > 120) return null;
  return { text, answers, correct, seconds };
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
