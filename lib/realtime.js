// WebSocket server + game HTTP routes. Hosts (logged-in admins) control the game;
// players join with the PIN and a nickname. Everyone receives state snapshots.
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Game } = require('./game');

function setupRealtime({ app, server, sessionParser, requireAuth, loadQuestions }) {
  let game = null;
  let joinUrl = '';
  const hosts = new Set();   // admins controlling the game
  const screens = new Set(); // public display screens (projector/TV), view only
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

  // Wrong-PIN guesses per address, so nobody can scan through PINs by reconnecting.
  const badPins = new Map(); // ip -> { count, since }
  const BAD_PIN_LIMIT = 20;
  const BAD_PIN_WINDOW = 10 * 60 * 1000;
  function tooManyBadPins(ip) {
    const e = badPins.get(ip);
    if (!e || Date.now() - e.since > BAD_PIN_WINDOW) { badPins.delete(ip); return false; }
    return e.count >= BAD_PIN_LIMIT;
  }
  function noteBadPin(ip) {
    const e = badPins.get(ip);
    if (!e || Date.now() - e.since > BAD_PIN_WINDOW) badPins.set(ip, { count: 1, since: Date.now() });
    else e.count += 1;
  }

  const send = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  // Coalesce many changes in the same tick into one broadcast.
  let pending = false;
  function changed() {
    if (pending) return;
    pending = true;
    setImmediate(() => {
      pending = false;
      broadcast();
    });
  }

  function broadcast() {
    for (const ws of hosts) send(ws, game ? game.hostView(joinUrl) : { t: 'nogame' });
    if (screens.size) {
      const view = game ? screenView() : { t: 'nogame' };
      for (const ws of screens) send(ws, view);
    }
    if (!game) return;
    for (const p of game.players.values()) {
      const view = game.playerView(p);
      for (const ws of p.sockets) send(ws, view);
    }
  }

  // Same as the host view, minus anything only the controller needs.
  function screenView() {
    const v = game.hostView(joinUrl);
    v.role = 'screen';
    v.players = v.players.map(({ nick, score, online }) => ({ nick, score, online }));
    return v;
  }

  function closeGame() {
    if (!game) return;
    game.stop();
    for (const p of game.players.values()) {
      for (const ws of p.sockets) { send(ws, { t: 'closed' }); ws.player = null; }
    }
    game = null;
    broadcast();
  }

  // ---------- HTTP routes (admin) ----------
  app.post('/api/game', requireAuth, (req, res) => {
    closeGame();
    game = new Game(loadQuestions(), changed);
    joinUrl = `${req.protocol}://${req.get('host')}/join?pin=${game.pin}`;
    changed();
    res.status(201).json({ pin: game.pin, questions: game.questions.length });
  });
  app.get('/api/game', requireAuth, (req, res) => {
    res.json(game ? { active: true, pin: game.pin, phase: game.phase, players: game.players.size } : { active: false });
  });
  app.delete('/api/game', requireAuth, (req, res) => { closeGame(); res.json({ ok: true }); });
  app.get('/api/game/qr.svg', async (req, res) => {
    if (!game) return res.status(404).end();
    try {
      const svg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#1f1f1f', light: '#ffffff' } });
      res.type('image/svg+xml').set('Cache-Control', 'no-store').send(svg);
    } catch (err) {
      console.error('QR code failed:', err);
      res.status(500).end();
    }
  });

  // ---------- WebSocket upgrade ----------
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy()); // e.g. connection reset during the handshake
    if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
    // Only accept connections from our own pages (blocks cross-site WebSocket hijacking).
    try {
      if (new URL(req.headers.origin).host !== req.headers.host) return socket.destroy();
    } catch { return socket.destroy(); }
    sessionParser(req, {}, () => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.isAdmin = !!(req.session && req.session.admin);
        ws.sessionID = req.sessionID;
        ws.sessionStore = req.sessionStore;
        // Render puts the visitor's address first in X-Forwarded-For
        ws.ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
        wss.emit('connection', ws);
      });
    });
  });

  function hostCommand(ws, m) {
    if (!game) return;
    if (m.t === 'start') { const err = game.start(); if (err) send(ws, { t: 'error', msg: err }); }
    else if (m.t === 'next') game.next(m.from); // "from" stops a double-click from skipping a question
    else if (m.t === 'finish') game.finish();
    else if (m.t === 'kick') {
      const p = game.kick(String(m.id));
      if (p) for (const s of p.sockets) { send(s, { t: 'kicked' }); s.player = null; }
    }
  }

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.player = null;
    ws.joinAttempts = 0;
    ws.on('pong', () => { ws.alive = true; });
    // Without this, a bad frame or an oversized message would crash the whole server.
    ws.on('error', () => ws.terminate());

    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m.t !== 'string') return;

      // ----- host -----
      if (m.t === 'host') {
        if (!ws.isAdmin) return send(ws, { t: 'error', msg: 'Not logged in' });
        hosts.add(ws);
        return send(ws, game ? game.hostView(joinUrl) : { t: 'nogame' });
      }
      if (m.t === 'screen') {
        screens.add(ws);
        return send(ws, game ? screenView() : { t: 'nogame' });
      }
      if (hosts.has(ws)) {
        // Re-check the login on every command, so logging out (or expiry) takes effect immediately.
        return ws.sessionStore.get(ws.sessionID, (err, sess) => {
          if (err || !sess || !sess.admin) {
            hosts.delete(ws);
            return send(ws, { t: 'error', msg: 'Not logged in' });
          }
          hostCommand(ws, m);
        });
      }

      // ----- player -----
      if (m.t === 'join' || m.t === 'rejoin') {
        if (++ws.joinAttempts > 30) return ws.close();
        if (tooManyBadPins(ws.ip)) return send(ws, { t: 'error', msg: 'Too many wrong PINs. Wait a few minutes and try again.' });
        if (!game || String(m.pin) !== game.pin) {
          if (m.t === 'rejoin') return send(ws, { t: 'gone' });
          noteBadPin(ws.ip);
          return send(ws, { t: 'error', msg: 'No game with that PIN. Check the number and try again.' });
        }
        let player;
        if (m.t === 'rejoin') {
          player = game.findByToken(m.token);
          if (!player) return send(ws, { t: 'gone' });
        } else {
          const r = game.addPlayer(m.nick);
          if (r.error) return send(ws, { t: 'error', msg: r.error });
          player = r.player;
        }
        if (ws.player) ws.player.sockets.delete(ws);
        ws.player = player;
        player.sockets.add(ws);
        send(ws, { t: 'joined', token: player.token, pin: game.pin, nick: player.nick });
        return changed();
      }
      if (m.t === 'answer' && ws.player && game) {
        return game.answer(ws.player, Number(m.q), Number(m.a));
      }
    });

    ws.on('close', () => {
      hosts.delete(ws);
      screens.delete(ws);
      if (ws.player) {
        ws.player.sockets.delete(ws);
        if (game) { changed(); game.maybeFinishEarly(); }
      }
    });
  });

  // Ping every 25s: keeps connections alive through proxies and drops dead ones.
  const heartbeat = setInterval(() => {
    for (const [ip, e] of badPins) if (Date.now() - e.since > BAD_PIN_WINDOW) badPins.delete(ip);
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue; }
      ws.alive = false;
      try { ws.ping(); } catch { ws.terminate(); }
    }
  }, 25000);
  wss.on('close', () => clearInterval(heartbeat));
}

module.exports = { setupRealtime };
