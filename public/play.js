const app = document.querySelector('#app');
const conn = document.querySelector('#conn');
const params = new URLSearchParams(location.search);
let pin = (params.get('pin') || '').replace(/\D/g, '').slice(0, 6);
let screen = ''; // which screen is showing: join | lobby | question | reveal | ended | message
let stopTimer = () => {};
let lastKey = '';
let send;

const tokenKey = (p) => 'quiz-token-' + p;
const savedToken = () => (pin ? localStorage.getItem(tokenKey(pin)) : null);
const forget = () => { if (pin) localStorage.removeItem(tokenKey(pin)); };
const fmtPin = (p) => p.slice(0, 3) + ' ' + p.slice(3);

function show(name, ...nodes) {
  stopTimer();
  stopTimer = () => {};
  screen = name;
  app.replaceChildren(...nodes);
}

function renderJoin(error = '') {
  lastKey = '';
  const err = h('p', { class: 'error', role: 'alert' }, error);
  const pinInput = h('input', { class: 'input', name: 'pin', inputmode: 'numeric', autocomplete: 'off', maxlength: 7, placeholder: '123 456', required: true });
  const nickInput = h('input', { class: 'input', name: 'nick', maxlength: 20, autocomplete: 'nickname', autocapitalize: 'words', enterkeyhint: 'go', placeholder: 'Your nickname', required: true });
  const button = h('button', { class: 'btn primary', type: 'submit' }, 'Join');
  const form = h('form', { class: 'panel auth' },
    h('div', { class: 'auth-head' }, h('h1', {}, 'Join game')),
    pin
      ? h('p', { class: 'muted small' }, 'Game PIN ', h('strong', {}, fmtPin(pin)))
      : h('label', { class: 'field' }, 'Game PIN', pinInput),
    h('label', { class: 'field' }, 'Nickname', nickInput),
    button,
    err,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = pin || pinInput.value.replace(/\D/g, '');
    if (p.length !== 6) { err.textContent = 'The PIN has 6 digits.'; return; }
    if (!nickInput.value.trim()) { err.textContent = 'Pick a nickname.'; return; }
    pin = p;
    err.textContent = '';
    button.disabled = true;
    send({ t: 'join', pin, nick: nickInput.value });
  });
  show('join', form);
  (pin ? nickInput : pinInput).focus();
}

function renderMessage(title, text) {
  lastKey = '';
  show('message', h('section', { class: 'pcenter' },
    h('h1', { class: 'title' }, title),
    h('p', { class: 'muted' }, text),
    h('a', { class: 'btn primary', href: '/join' }, 'Join a game'),
  ));
}

const header = (s) => h('div', { class: 'phead' },
  h('span', { class: 'nick' }, s.me.nick),
  h('span', { class: 'score' }, s.me.score + ' pts'),
);

function renderLobby(s) {
  show('lobby', header(s), h('section', { class: 'pcenter' },
    h('p', { class: 'eyebrow' }, "You're in!"),
    h('h1', { class: 'title' }, 'Waiting for the host to start…'),
    h('p', { class: 'muted small' }, s.players.length + (s.players.length === 1 ? ' player' : ' players') + ' in the lobby'),
    h('div', { class: 'chips' }, s.players.map((n) => h('span', { class: 'chip' + (n === s.me.nick ? ' me' : '') }, n))),
  ));
}

function renderQuestion(s) {
  const q = s.question;
  const timer = h('span', { class: 'ptimer' });
  const picked = s.myAnswer;
  const status = h('p', { class: 'muted small', style: 'text-align:center' }, picked != null ? 'Answer locked in. Waiting for the others…' : '');
  const buttons = q.answers.map((a, i) => h('button', {
    class: 'tile c' + i + (picked === i ? ' picked' : '') + (picked != null && picked !== i ? ' dim' : ''),
    disabled: picked != null,
    onclick: () => {
      send({ t: 'answer', q: q.index, a: i });
      buttons.forEach((b, j) => { b.disabled = true; b.classList.add(j === i ? 'picked' : 'dim'); });
      status.textContent = 'Answer locked in. Waiting for the others…';
      if (navigator.vibrate) navigator.vibrate(30);
    },
  }, h('span', { class: 'letter' }, LETTERS[i]), h('span', { class: 'atext' }, a)));
  show('question', header(s), h('section', { class: 'pq' },
    h('div', { class: 'row-between' }, h('p', { class: 'eyebrow' }, `Question ${q.index + 1} of ${q.total}`), timer),
    h('h1', { class: 'qtext' }, q.text),
    h('div', { class: 'tiles' }, buttons),
    status,
  ));
  stopTimer = countdown(timer, q.remainingMs, (left) => {
    timer.classList.toggle('low', left <= 5000);
    if (left <= 0 && !buttons[0].disabled) {
      buttons.forEach((b) => { b.disabled = true; });
      status.textContent = "Time's up!";
    }
  });
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function renderReveal(s) {
  const r = s.result;
  const q = s.question;
  const title = !r.answered ? "Time's up" : r.correct ? 'Correct!' : 'Not quite';
  show('reveal', header(s), h('section', { class: 'pcenter result ' + (r.correct ? 'good' : 'bad') },
    h('h1', { class: 'title' }, title),
    r.correct
      ? h('p', { class: 'gain big' }, '+' + r.points)
      : h('p', { class: 'muted' }, 'The answer was ', h('strong', {}, LETTERS[q.correct] + ': ' + q.answers[q.correct])),
    h('p', { class: 'muted' }, 'You are ', h('strong', {}, ordinal(r.rank)), ' of ' + r.of),
    h('p', { class: 'muted small' }, q.index + 1 < q.total ? 'Next question coming up…' : 'Final results coming up…'),
  ));
}

function renderEnded(s) {
  const r = s.result;
  show('ended', header(s), h('section', { class: 'pcenter' },
    h('p', { class: 'eyebrow' }, 'Game over'),
    h('h1', { class: 'title' }, 'You finished ' + ordinal(r.rank)),
    h('p', { class: 'muted' }, s.me.score + ' points'),
    h('ol', { class: 'board' }, s.podium.map((p, i) => h('li', { class: p.nick === s.me.nick ? 'me' : '' },
      h('span', { class: 'rank' }, i + 1), h('span', { class: 'nick' }, p.nick), h('span', { class: 'score' }, p.score)))),
    h('a', { class: 'btn ghost', href: '/join' }, 'Play again'),
  ));
}

function render(s) {
  // Rebuild only when something this player can see has changed (keeps the timer smooth).
  const key = s.phase === 'lobby' ? 'lobby|' + s.players.join('|')
    : s.phase + '|' + (s.question ? s.question.index : '') + '|' + s.me.score;
  if (key === lastKey) return;
  lastKey = key;
  if (s.phase === 'lobby') renderLobby(s);
  else if (s.phase === 'question') renderQuestion(s);
  else if (s.phase === 'reveal') renderReveal(s);
  else renderEnded(s);
}

send = live({
  onOpen: (s) => {
    const token = savedToken();
    if (token) s({ t: 'rejoin', pin, token });
    else if (screen !== 'join' && screen !== 'message' && screen !== 'ended') renderJoin(); // don't wipe a half-typed form
  },
  onStatus: (ok) => { conn.hidden = ok; },
  onMessage: (m) => {
    if (m.t === 'joined') {
      pin = m.pin;
      localStorage.setItem(tokenKey(pin), m.token);
      history.replaceState(null, '', '/join?pin=' + pin);
    } else if (m.t === 'state') render(m);
    else if (m.t === 'error') {
      const form = screen === 'join' && app.querySelector('form');
      if (/PIN/.test(m.msg) || !form) { pin = ''; renderJoin(m.msg); } // wrong PIN: show the PIN field again
      else {
        form.querySelector('.error').textContent = m.msg;
        form.querySelector('button[type=submit]').disabled = false;
      }
    } else if (m.t === 'gone') { forget(); renderJoin(); }
    else if (m.t === 'kicked') { forget(); renderMessage('Removed', 'The host removed you from the game.'); }
    else if (m.t === 'closed') {
      forget();
      if (screen !== 'ended') renderMessage('Game closed', 'The host closed this game.'); // keep final results on screen
    }
  },
});
