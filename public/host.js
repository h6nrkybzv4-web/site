// Used by two pages:
//   /host   (mode "control") – admin only: start, next, remove players, end. No QR code.
//   /screen (mode "screen")  – public display for a projector/TV: QR code, lobby, questions, results. No buttons.
const MODE = document.body.dataset.mode === 'screen' ? 'screen' : 'control';
const CONTROL = MODE === 'control';
const app = document.querySelector('#app');
const pinTag = document.querySelector('#pinTag');
const endBtn = document.querySelector('#endBtn');
const conn = document.querySelector('#conn');
const screenUrl = location.origin + '/screen';
let stopTimer = () => {};
let lastKey = '';
let phase = null;
let step = null; // e.g. "question:2", sent back with Next so a double-click can't skip a question
let send;

const fmtPin = (pin) => pin.slice(0, 3) + ' ' + pin.slice(3);

async function newGame() {
  const res = await fetch('/api/game', { method: 'POST' });
  if (res.status === 401) location.href = '/login';
  else if (!res.ok) toast('Could not create a game. Try again.');
}

function toast(text) {
  const el = h('div', { class: 'toast', role: 'alert' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

// Player photo (selfie) or their initials when they skipped it.
function avatar(p, size) {
  const cls = 'avatar' + (size ? ' ' + size : '');
  if (p.photo) return h('img', { class: cls, src: p.photo, alt: '', loading: 'lazy' });
  const initials = p.nick.split(' ').map((w) => [...w][0] || '').join('').slice(0, 2).toUpperCase();
  return h('span', { class: cls + ' initials', 'aria-hidden': 'true' }, initials || '?');
}

const openScreenBtn = (cls) => h('a', { class: 'btn ' + cls, href: '/screen', target: '_blank', rel: 'noopener' }, 'Open display screen ↗');

function renderNoGame() {
  phase = null;
  pinTag.textContent = '';
  if (endBtn) endBtn.hidden = true;
  if (!CONTROL) {
    app.replaceChildren(h('section', { class: 'center-col' },
      h('img', { class: 'logo', src: '/logo.svg?v=1', alt: '', width: 200, height: 221 }),
      h('p', { class: 'eyebrow' }, 'Waiting for the next game…'),
    ));
    return;
  }
  app.replaceChildren(h('section', { class: 'center-col' },
    h('h1', { class: 'title' }, 'No game running'),
    h('p', { class: 'muted' }, 'Create a game, then show the display screen to the players.'),
    h('div', { class: 'actions-row' },
      h('button', { class: 'btn primary', onclick: newGame }, 'Create game'),
      h('a', { class: 'btn ghost', href: '/admin' }, 'Back to questions'),
    ),
  ));
}

function playerChips(s) {
  if (!s.players.length) return [h('p', { class: 'muted' }, 'Waiting for players to join…')];
  return s.players.map((p) => CONTROL
    ? h('button', {
        class: 'pcardx' + (p.online ? '' : ' offline'),
        title: 'Remove ' + p.nick,
        onclick: () => { if (confirm('Remove ' + p.nick + ' from the game?')) send({ t: 'kick', id: p.id }); },
      }, avatar(p), h('span', { class: 'pname' }, p.nick))
    : h('span', { class: 'pcardx' + (p.online ? '' : ' offline') }, avatar(p), h('span', { class: 'pname' }, p.nick)));
}

function renderLobby(s) {
  const where = s.joinUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, '');
  const left = CONTROL
    ? h('div', { class: 'panel joinbox' },
        h('p', { class: 'eyebrow' }, 'Display screen'),
        h('p', { class: 'muted' }, 'Show the QR code to the players by opening this on the projector or TV:'),
        h('p', { class: 'screen-url' }, screenUrl.replace(/^https?:\/\//, '')),
        openScreenBtn('primary'),
        h('p', { class: 'muted small' }, 'Game PIN ', h('strong', {}, fmtPin(s.pin))),
      )
    : h('div', { class: 'panel joinbox' },
        h('p', { class: 'eyebrow' }, 'Scan to join'),
        h('img', { class: 'qr', src: '/api/game/qr.svg?pin=' + s.pin, alt: 'QR code to join the game', width: 320, height: 320 }),
        h('p', { class: 'muted small' }, 'or go to ', h('strong', {}, where), ' and enter'),
        h('p', { class: 'bigpin' }, fmtPin(s.pin)),
      );
  app.replaceChildren(h('section', { class: 'lobby' },
    left,
    h('div', { class: 'lobby-side' },
      h('div', { class: 'row-between' },
        h('h2', { class: 'eyebrow' }, 'Players', h('span', { class: 'count' }, s.players.length)),
        h('span', { class: 'muted small' }, s.questionCount + (s.questionCount === 1 ? ' question' : ' questions')),
      ),
      h('div', { class: 'people' }, playerChips(s)),
      CONTROL && s.players.length > 0 && h('p', { class: 'muted small' }, 'Click a name to remove that player.'),
      CONTROL && h('button', { class: 'btn primary wide', disabled: !s.players.length || !s.questionCount, onclick: () => send({ t: 'start' }) }, 'Start game'),
      CONTROL && !s.questionCount && h('p', { class: 'muted small' }, 'Add questions on the Questions page first.'),
      !CONTROL && h('p', { class: 'muted' }, 'The game starts soon…'),
    ),
  ));
}

function answerTiles(q, counts) {
  const max = counts ? Math.max(1, ...counts) : 1;
  return h('div', { class: 'tiles' }, q.answers.map((a, i) => h('div', {
    class: 'tile c' + i + (counts ? (i === q.correct ? ' right' : ' dim') : ''),
  },
    h('span', { class: 'letter' }, LETTERS[i]),
    h('span', { class: 'atext' }, a),
    counts && h('span', { class: 'acount' }, counts[i]),
    counts && h('span', { class: 'abar', style: `width:${(counts[i] / max) * 100}%` }),
  )));
}

const answeredText = (s) => [h('strong', {}, s.answered), ` / ${s.players.length} answered`];

// Song info card shown on the reveal (and the "now playing" note while it plays).
const songCard = (a) => h('div', { class: 'song big' },
  a.artwork ? h('img', { src: a.artwork, alt: '', width: 72, height: 72 }) : h('span', { class: 'song-art' }, '♪'),
  h('span', { class: 'song-meta' }, h('span', { class: 'eyebrow' }, 'The song was'), h('strong', {}, a.title), h('span', { class: 'muted' }, a.artist)),
);

function playClip(q) {
  if (CONTROL || !q.audio || !q.audio.url) return;
  const offset = Math.max(0, q.seconds - q.remainingMs / 1000); // join in at the right spot after a reload
  sound.play(q.audio.url, offset).then((ok) => {
    if (!ok) showSoundButton(true);
    else if (soundBtn) soundBtn.hidden = true; // browser already allows sound
  });
}

function renderQuestion(s) {
  const q = s.question;
  playClip(q);
  const timer = h('div', { class: 'timer' });
  const ring = h('div', { class: 'ring' }, timer);
  app.replaceChildren(h('section', { class: 'qview' },
    h('div', { class: 'row-between' },
      h('p', { class: 'eyebrow' }, `Question ${q.index + 1} of ${q.total}`),
      h('p', { class: 'muted', id: 'answered' }, answeredText(s)),
    ),
    h('div', { class: 'qhead' }, h('h1', { class: 'qtext' }, q.text), ring),
    q.audio && h('p', { class: 'now-playing' }, h('span', { class: 'eq' }, h('i'), h('i'), h('i')),
      CONTROL ? 'Song is playing on the display screen' : 'Listen…'),
    answerTiles(q, null),
    CONTROL && h('div', { class: 'actions-row' }, h('button', { class: 'btn ghost', onclick: () => send({ t: 'next', from: step }) }, 'Stop timer')),
  ));
  stopTimer = countdown(timer, q.remainingMs, (left) => {
    ring.style.setProperty('--p', (left / (q.seconds * 1000)) * 100);
    ring.classList.toggle('low', left <= 5000);
  });
}

function leaderboard(list, showGain) {
  return h('ol', { class: 'board' }, list.map((p, i) => h('li', {},
    h('span', { class: 'rank' }, i + 1),
    avatar(p, 'sm'),
    h('span', { class: 'nick' }, p.nick),
    showGain && p.lastPoints ? h('span', { class: 'gain' }, '+' + p.lastPoints) : null,
    h('span', { class: 'score' }, p.score),
  )));
}

function renderReveal(s) {
  const q = s.question;
  const last = q.index + 1 >= q.total;
  app.replaceChildren(h('section', { class: 'qview' },
    h('p', { class: 'eyebrow' }, `Question ${q.index + 1} of ${q.total}`),
    h('h1', { class: 'qtext' }, q.text),
    q.audio && q.audio.title && songCard(q.audio),
    answerTiles(q, s.counts),
    h('div', { class: 'reveal-bottom' },
      h('div', {}, h('h2', { class: 'eyebrow' }, 'Top players'), leaderboard(s.leaderboard, true)),
      CONTROL && h('button', { class: 'btn primary', onclick: () => send({ t: 'next', from: step }) }, last ? 'Show final results' : 'Next question →'),
    ),
  ));
}

function renderEnded(s) {
  const [first, second, third] = s.leaderboard;
  const step = (p, place) => p && h('div', { class: 'step p' + place },
    avatar(p, 'lg'),
    h('span', { class: 'nick' }, p.nick),
    h('span', { class: 'score' }, p.score + ' pts'),
    h('div', { class: 'block' }, place),
  );
  app.replaceChildren(h('section', { class: 'center-col' },
    h('h1', { class: 'title' }, 'Final results'),
    s.leaderboard.length
      ? h('div', { class: 'podium' }, step(second, 2), step(first, 1), step(third, 3))
      : h('p', { class: 'muted' }, 'Nobody played this time.'),
    s.leaderboard.length > 3 && leaderboard(s.leaderboard, false),
    CONTROL && h('div', { class: 'actions-row' },
      h('button', { class: 'btn primary', onclick: newGame }, 'New game'),
      h('a', { class: 'btn ghost', href: '/admin' }, 'Back to questions'),
    ),
  ));
}

function render(s) {
  phase = s.phase;
  step = s.step;
  pinTag.textContent = 'PIN ' + fmtPin(s.pin);
  if (endBtn) {
    endBtn.hidden = false;
    endBtn.textContent = s.phase === 'lobby' || s.phase === 'ended' ? 'Close game' : 'End game';
  }
  // While a question runs, only update the answered count so the timer doesn't restart.
  if (s.phase === 'question') {
    const key = 'q' + s.question.index;
    if (key === lastKey) {
      const el = document.querySelector('#answered');
      if (el) el.replaceChildren(...answeredText(s));
      return;
    }
    lastKey = key;
  } else lastKey = '';
  stopTimer();
  if (s.phase !== 'question') sound.stop();
  if (s.phase === 'lobby') renderLobby(s);
  else if (s.phase === 'question') renderQuestion(s);
  else if (s.phase === 'reveal') renderReveal(s);
  else renderEnded(s);
}

// Display screen: browsers need one click before a page may play sound.
const soundBtn = document.querySelector('#soundBtn');
function showSoundButton(blocked) {
  if (!soundBtn) return;
  soundBtn.hidden = false;
  soundBtn.classList.toggle('blocked', !!blocked);
  soundBtn.textContent = blocked ? '🔊 Click to play the song' : '🔊 Turn on sound';
}
if (soundBtn) {
  showSoundButton(false);
  soundBtn.addEventListener('click', () => {
    sound.unlock().then(() => { soundBtn.hidden = true; }, () => showSoundButton(true));
  });
}

if (endBtn) endBtn.addEventListener('click', async () => {
  if (phase === 'lobby' || phase === 'ended') {
    if (!confirm(phase === 'lobby' ? 'Close this game? Players in the lobby will be sent away.' : 'Close this game? The display screen goes back to the logo.')) return;
    await fetch('/api/game', { method: 'DELETE' });
  } else if (confirm('End the game now and show the final results?')) {
    send({ t: 'finish' });
  }
});

send = live({
  onOpen: (s) => s({ t: CONTROL ? 'host' : 'screen' }),
  onStatus: (ok) => { conn.hidden = ok; },
  onMessage: (m) => {
    if (m.t === 'state') render(m);
    else if (m.t === 'nogame') { stopTimer(); sound.stop(); lastKey = ''; renderNoGame(); }
    else if (m.t === 'error') {
      if (m.msg === 'Not logged in') location.href = '/login';
      else toast(m.msg);
    }
  },
});
