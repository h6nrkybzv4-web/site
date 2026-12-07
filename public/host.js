const app = document.querySelector('#app');
const pinTag = document.querySelector('#pinTag');
const endBtn = document.querySelector('#endBtn');
const conn = document.querySelector('#conn');
let stopTimer = () => {};
let lastKey = '';
let phase = null;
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

function renderNoGame() {
  phase = null;
  pinTag.textContent = '';
  endBtn.hidden = true;
  app.replaceChildren(h('section', { class: 'center-col' },
    h('h1', { class: 'title' }, 'No game running'),
    h('p', { class: 'muted' }, 'Create a game to get a QR code players can scan.'),
    h('div', { class: 'actions-row' },
      h('button', { class: 'btn primary', onclick: newGame }, 'Create game'),
      h('a', { class: 'btn ghost', href: '/admin' }, 'Back to questions'),
    ),
  ));
}

function renderLobby(s) {
  const players = s.players.length
    ? s.players.map((p) => h('button', {
        class: 'chip' + (p.online ? '' : ' offline'),
        title: 'Remove ' + p.nick,
        onclick: () => { if (confirm('Remove ' + p.nick + ' from the game?')) send({ t: 'kick', id: p.id }); },
      }, p.nick))
    : [h('p', { class: 'muted' }, 'Waiting for players to join…')];
  const where = s.joinUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, '');
  app.replaceChildren(h('section', { class: 'lobby' },
    h('div', { class: 'panel joinbox' },
      h('p', { class: 'eyebrow' }, 'Scan to join'),
      h('img', { class: 'qr', src: '/api/game/qr.svg?pin=' + s.pin, alt: 'QR code to join the game', width: 320, height: 320 }),
      h('p', { class: 'muted small' }, 'or go to ', h('strong', {}, where), ' and enter'),
      h('p', { class: 'bigpin' }, fmtPin(s.pin)),
    ),
    h('div', { class: 'lobby-side' },
      h('div', { class: 'row-between' },
        h('h2', { class: 'eyebrow' }, 'Players', h('span', { class: 'count' }, s.players.length)),
        h('span', { class: 'muted small' }, s.questionCount + (s.questionCount === 1 ? ' question' : ' questions')),
      ),
      h('div', { class: 'chips' }, players),
      s.players.length > 0 && h('p', { class: 'muted small' }, 'Click a name to remove that player.'),
      h('button', { class: 'btn primary wide', disabled: !s.players.length || !s.questionCount, onclick: () => send({ t: 'start' }) }, 'Start game'),
      !s.questionCount && h('p', { class: 'muted small' }, 'Add questions on the Questions page first.'),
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

function renderQuestion(s) {
  const q = s.question;
  const timer = h('div', { class: 'timer' });
  const ring = h('div', { class: 'ring' }, timer);
  app.replaceChildren(h('section', { class: 'qview' },
    h('div', { class: 'row-between' },
      h('p', { class: 'eyebrow' }, `Question ${q.index + 1} of ${q.total}`),
      h('p', { class: 'muted', id: 'answered' }, answeredText(s)),
    ),
    h('div', { class: 'qhead' }, h('h1', { class: 'qtext' }, q.text), ring),
    answerTiles(q, null),
    h('div', { class: 'actions-row' }, h('button', { class: 'btn ghost', onclick: () => send({ t: 'next' }) }, 'Stop timer')),
  ));
  stopTimer = countdown(timer, q.remainingMs, (left) => {
    ring.style.setProperty('--p', (left / (q.seconds * 1000)) * 100);
    ring.classList.toggle('low', left <= 5000);
  });
}

function leaderboard(list, showGain) {
  return h('ol', { class: 'board' }, list.map((p, i) => h('li', {},
    h('span', { class: 'rank' }, i + 1),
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
    answerTiles(q, s.counts),
    h('div', { class: 'reveal-bottom' },
      h('div', {}, h('h2', { class: 'eyebrow' }, 'Top players'), leaderboard(s.leaderboard, true)),
      h('button', { class: 'btn primary', onclick: () => send({ t: 'next' }) }, last ? 'Show final results' : 'Next question →'),
    ),
  ));
}

function renderEnded(s) {
  const [first, second, third] = s.leaderboard;
  const step = (p, place) => p && h('div', { class: 'step p' + place },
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
    h('div', { class: 'actions-row' },
      h('button', { class: 'btn primary', onclick: newGame }, 'New game'),
      h('a', { class: 'btn ghost', href: '/admin' }, 'Back to questions'),
    ),
  ));
}

function render(s) {
  phase = s.phase;
  pinTag.textContent = 'PIN ' + fmtPin(s.pin);
  endBtn.hidden = s.phase === 'ended';
  endBtn.textContent = s.phase === 'lobby' ? 'Close game' : 'End game';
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
  if (s.phase === 'lobby') renderLobby(s);
  else if (s.phase === 'question') renderQuestion(s);
  else if (s.phase === 'reveal') renderReveal(s);
  else renderEnded(s);
}

endBtn.addEventListener('click', async () => {
  if (phase === 'lobby') {
    if (!confirm('Close this game? Players in the lobby will be sent away.')) return;
    await fetch('/api/game', { method: 'DELETE' });
  } else if (confirm('End the game now and show the final results?')) {
    send({ t: 'finish' });
  }
});

send = live({
  onOpen: (s) => s({ t: 'host' }),
  onStatus: (ok) => { conn.hidden = ok; },
  onMessage: (m) => {
    if (m.t === 'state') render(m);
    else if (m.t === 'nogame') { stopTimer(); lastKey = ''; renderNoGame(); }
    else if (m.t === 'error') {
      if (m.msg === 'Not logged in') location.href = '/login';
      else toast(m.msg);
    }
  },
});
