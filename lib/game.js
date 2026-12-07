// One live quiz game, kept in memory. The server is the source of truth:
// it runs the timer, checks answers and scores them. Clients only display
// the snapshots they are sent (see hostView / playerView).
const crypto = require('crypto');

const MAX_PLAYERS = 200;
const MAX_POINTS = 1000;
const REVEAL_GRACE_MS = 400; // small allowance for network delay at the buzzer

class Game {
  constructor(questions, onChange) {
    this.pin = String(crypto.randomInt(100000, 1000000));
    this.questions = questions.map((q) => ({ ...q })); // snapshot, edits during a game don't affect it
    this.phase = 'lobby'; // lobby | question | reveal | ended
    this.index = -1;
    this.players = new Map(); // id -> player
    this.endsAt = 0;
    this.startedAt = 0;
    this.timer = null;
    this.onChange = onChange; // called whenever clients need a fresh snapshot
  }

  // ---------- players ----------
  // photo: a small JPEG Buffer (already checked by the caller) or null
  addPlayer(nick, photo = null) {
    nick = String(nick ?? '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '') // invisible characters
      .replace(/\s+/g, ' ')
      .trim();
    if (this.phase === 'ended') return { error: 'This game has ended.' };
    if (nick.length < 1 || nick.length > 20) return { error: 'Your name must be 1–20 characters.' };
    if (this.players.size >= MAX_PLAYERS) return { error: 'The game is full.' };
    const taken = [...this.players.values()].some((p) => p.nick.toLowerCase() === nick.toLowerCase());
    if (taken) return { error: 'That name is already taken. Add a letter or pick another one.' };
    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(24).toString('hex'),
      nick,
      photo,
      photoId: crypto.randomBytes(12).toString('hex'), // unguessable id for the photo URL
      score: 0,
      answer: null, // { a, points, correct } for the current question
      lastPoints: 0,
      sockets: new Set(),
    };
    this.players.set(player.id, player);
    this.onChange();
    return { player };
  }

  photoById(photoId) {
    for (const p of this.players.values()) if (p.photo && p.photoId === photoId) return p.photo;
    return null;
  }

  // Public info about a player, safe to show on every screen.
  card(p) {
    return { nick: p.nick, score: p.score, online: p.sockets.size > 0, photo: p.photo ? '/api/game/photo/' + p.photoId + '.jpg' : null };
  }

  findByToken(token) {
    if (typeof token !== 'string') return null;
    for (const p of this.players.values()) {
      if (p.token.length === token.length && crypto.timingSafeEqual(Buffer.from(p.token), Buffer.from(token))) return p;
    }
    return null;
  }

  kick(id) {
    const p = this.players.get(id);
    if (!p) return null;
    this.players.delete(id);
    this.onChange();
    this.maybeFinishEarly();
    return p;
  }

  // ---------- flow (host actions) ----------
  start() {
    if (this.phase !== 'lobby') return 'The game has already started.';
    if (!this.questions.length) return 'Add some questions first.';
    if (!this.players.size) return 'Wait for at least one player to join.';
    this.nextQuestion();
    return null;
  }

  // Where the game is right now, e.g. "question:2". The host sends this back with "next".
  step() { return this.phase + ':' + this.index; }

  next(from) {
    if (from !== undefined && from !== this.step()) return; // stale click (e.g. double-click)
    if (this.phase === 'question') return this.reveal();
    if (this.phase !== 'reveal') return;
    if (this.index + 1 >= this.questions.length) this.finish();
    else this.nextQuestion();
  }

  nextQuestion() {
    this.index += 1;
    const q = this.questions[this.index];
    for (const p of this.players.values()) { p.answer = null; p.lastPoints = 0; }
    this.phase = 'question';
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + q.seconds * 1000;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reveal(), q.seconds * 1000 + REVEAL_GRACE_MS);
    this.onChange();
  }

  reveal() {
    if (this.phase !== 'question') return;
    clearTimeout(this.timer);
    this.phase = 'reveal';
    this.onChange();
  }

  finish() {
    clearTimeout(this.timer);
    this.phase = 'ended';
    this.onChange();
  }

  stop() { clearTimeout(this.timer); }

  // ---------- answering ----------
  answer(player, qIndex, a) {
    if (this.phase !== 'question' || qIndex !== this.index) return;
    if (player.answer || !Number.isInteger(a) || a < 0 || a > 3) return;
    const q = this.questions[this.index];
    const elapsed = Date.now() - this.startedAt;
    const limit = q.seconds * 1000;
    if (elapsed > limit + REVEAL_GRACE_MS) return;
    const correct = a === q.correct;
    // Faster correct answers score more: 1000 points instantly, down to 500 at the buzzer.
    const frac = Math.min(Math.max(elapsed / limit, 0), 1);
    const points = correct ? Math.round(MAX_POINTS * (1 - frac / 2)) : 0;
    player.answer = { a, correct, points };
    player.lastPoints = points;
    player.score += points;
    this.onChange();
    this.maybeFinishEarly();
  }

  maybeFinishEarly() {
    if (this.phase !== 'question') return;
    const active = [...this.players.values()].filter((p) => p.sockets.size > 0);
    if (active.length && active.every((p) => p.answer)) this.reveal();
  }

  // ---------- snapshots ----------
  ranking() {
    return [...this.players.values()].sort((x, y) => y.score - x.score || x.nick.localeCompare(y.nick));
  }

  rankOf(player) {
    return this.ranking().findIndex((p) => p.id === player.id) + 1;
  }

  // withCorrect: include the right answer and the song name (only after the reveal).
  // withAudioUrl: include the clip URL (the display screen plays it; phones don't need it).
  questionView(withCorrect, withAudioUrl) {
    const q = this.questions[this.index];
    if (!q) return null;
    let audio = null;
    if (q.audio) {
      audio = {};
      if (withAudioUrl) audio.url = q.audio.url;
      if (withCorrect) Object.assign(audio, { title: q.audio.title, artist: q.audio.artist, artwork: q.audio.artwork });
    }
    return {
      audio,
      index: this.index,
      total: this.questions.length,
      text: q.text,
      answers: q.answers,
      seconds: q.seconds,
      remainingMs: Math.max(0, this.endsAt - Date.now()),
      ...(withCorrect ? { correct: q.correct } : {}),
    };
  }

  answerCounts() {
    const counts = [0, 0, 0, 0];
    for (const p of this.players.values()) if (p.answer) counts[p.answer.a] += 1;
    return counts;
  }

  top(n) {
    return this.ranking().slice(0, n).map((p) => ({ ...this.card(p), lastPoints: p.lastPoints }));
  }

  hostView(joinUrl) {
    const revealed = this.phase === 'reveal' || this.phase === 'ended';
    return {
      t: 'state',
      role: 'host',
      phase: this.phase,
      step: this.step(),
      pin: this.pin,
      joinUrl,
      questionCount: this.questions.length,
      players: [...this.players.values()].map((p) => ({ id: p.id, ...this.card(p) })),
      question: this.phase === 'lobby' ? null : this.questionView(revealed, true),
      answered: [...this.players.values()].filter((p) => p.answer).length,
      counts: revealed ? this.answerCounts() : null,
      leaderboard: revealed ? this.top(this.phase === 'ended' ? 10 : 5) : null,
    };
  }

  playerView(player) {
    const revealed = this.phase === 'reveal' || this.phase === 'ended';
    const view = {
      t: 'state',
      role: 'player',
      phase: this.phase,
      pin: this.pin,
      me: this.card(player),
      players: this.phase === 'lobby' ? [...this.players.values()].map((p) => this.card(p)) : null,
      question: this.phase === 'question' || this.phase === 'reveal' ? this.questionView(this.phase === 'reveal', false) : null,
      myAnswer: player.answer ? player.answer.a : null,
    };
    if (revealed) {
      view.result = {
        correct: !!(player.answer && player.answer.correct),
        answered: !!player.answer,
        points: player.lastPoints,
        rank: this.rankOf(player),
        of: this.players.size,
      };
    }
    if (this.phase === 'ended') view.podium = this.top(3);
    return view;
  }
}

module.exports = { Game };
