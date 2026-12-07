const app = document.querySelector('#app');
const conn = document.querySelector('#conn');
const params = new URLSearchParams(location.search);
let pin = (params.get('pin') || '').replace(/\D/g, '').slice(0, 6);
let joined = false;
let stopTimer = () => {};
let lastKey = '';
let joinError = '';
let send;

const tokenKey = (p) => 'quiz-token-' + p;
const savedToken = () => (pin ? localStorage.getItem(tokenKey(pin)) : null);

function renderJoin() {
  stopTimer();
  lastKey = '';
  const err = h('p', { class: 'error', role: 'alert' }, joinError);
  const pinInput = h('input', { name: 'pin', inputmode: 'numeric', pattern: '[0-9 ]*', maxlength: 7, autocomplete: 'off', placeholder: '123 456', required: true });
  pinInput.value = pin;
  const nickInput = h('input', { name: 'nick', maxlength: 20, autocomplete: 'nickname', autocapitalize: 'words', placeholder: 'Your nickname', required: true });
  const form = h('form', { class: 'auth pcard' },
    h('div', { class: 'auth-head' }, h('h1', {}, 'Join game')),
    pin ? null : h('label', {}, 'Game PIN', pinInput),
    pin ? h('p', { class: 'muted small' }, 'Game PIN ', h('strong', {}, pin.slice(0, 3) + ' ' + pin.slice(3))) : null,
    h('label', {}, 'Nickname', nickInput),
    h('button', { type: 'submit' }, 'Join'),
    err,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!pin) pin = pinInput.value.replace(/\D/g, '');
    if (pin.length !== 6) { err.textContent = 'The PIN has 6 digits.'; return; }
    err.textContent = '';
    form.querySelector('button').disabled = true;
    send({ t: 'join', pin, nick: nickInput.value });
  });
  app.replaceChildren(form);
  (pin ? nickInput : pinInput).focus();
}

function renderMessage(title, text) {
  stopTimer();
  lastKey = '';
  joined = false;
  app.replaceChildren(h('section', { class: 'pcenter' },
    h('h1', { class: 'gtitle' }, title),
    h('p', { class: 'muted' }, text),
    h('a', { class: 'gbtn primary', href: '/join' }, 'Join a game'),
  ));
}

function header(s) {
  return h('div', { class: 'phead' },
    h('span', { class: 'nick' }, s.me.nick),
    h('span', { class: 'score' }, s.me.score + ' pts'),
  );
}

function renderLobby(s) {
  app.replaceChildren(
    header(s),
    h('section', { class: 'pcenter' },
      h('p', { class: 'eyebrow' }, "You're in!"),
      h('h1', { class: 'gtitle' }, 'Waiting for the host to start…'),
      h('p', { class: 'muted small' }, s.players.length + (s.players.length === 1 ? ' player' : ' players') + ' in the lobby'),
      h('div', { class: 'chips' }, s.players.map((n) => h('span', { class: 'chip' + (n === s.me.nick ? ' me' : '') }, n))),
    ),
  );
}

function renderQuestion(s) {
  const q = s.question;
  const timer = h('span', { class: 'ptimer' });
  const picked = s.myAnswer;
  const buttons = q.answers.map((a, i) => h('button', {
    class: 'tile t' + i + (picked === i ? ' picked' : '') + (picked != null && picked !== i ? ' dim' : ''),
    disabled: picked != null,
    onclick: () => {
      send({ t: 'answer', q: q.index, a: i });
      buttons.forEach((b, j) => { b.disabled = true; b.classList.toggle(j === i ? 'picked' : 'dim', true); });
      status.textContent = 'Answer locked in. Waiting for others…';
    },
  }, h('span', { class: 'letter' }, LETTERS[i]), h('span', { class: 'atext' }, a)));
  const status = h('p', { class: 'muted small center' }, picked != null ? 'Answer locked in. Waiting for others…' : '');
  app.replaceChildren(
    header(s),
    h('section', { class: 'pq' },
      h('div', { class: 'row-between' }, h('p', { class: 'eyebrow' }, `Question ${q.index + 1} / ${q.total}`), timer),
      h('h1', { class: 'qtext' }, q.text),
      h('div', { class: 'tiles' }, buttons),
      status,
    ),
  );
  stopTimer = countdown(timer, q.remainingMs, (left) => {
    if (left <= 0 && picked == null) buttons.forEach((b) => { b.disabled = true; });
  });
}

function renderReveal(s) {
  const r = s.result;
  const q = s.question;
  const title = !r.answered ? "Time's up" : r.correct ? 'Correct!' : 'Not quite';
  app.replaceChildren(
    header(s),
    h('section', { class: 'pcenter result ' + (r.correct ? 'good' : 'bad') },
      h('h1', { class: 'gtitle' }, title),
      r.correct ? h('p', { class: 'gain big' }, '+' + r.points) : h('p', { class: 'muted' }, 'The answer was ', h('strong', {}, LETTERS[q.correct] + ': ' + q.answers[q.correct])),
      h('p', { class: 'muted' }, 'You are ', h('strong', {}, ordinal(r.rank)), ' of ' + r.of),
      h('p', { class: 'muted small' }, 'Next question coming up…'),
    ),
  );
}

function renderEnded(s) {
  const r = s.result;
  app.replaceChildren(
    header(s),
    h('section', { class: 'pcenter' },
      h('p', { class: 'eyebrow' }, 'Game over'),
      h('h1', { class: 'gtitle' }, 'You finished ' + ordinal(r.rank)),
      h('p', { class: 'muted' }, s.me.score + ' points'),
      h('ol', { class: 'board' }, s.podium.map((p, i) => h('li', {},
        h('span', { class: 'rank' }, i + 1), h('span', { class: 'nick' }, p.nick), h('span', { class: 'score' }, p.score)))),
    ),
  );
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function render(s) {
  const key = s.phase === 'question' ? 'q' + s.question.index : s.phase === 'lobby' ? 'lobby' + s.players.join('|') : s.phase + (s.question ? s.question.index : '');
  if (key === lastKey) return; // nothing a player sees has changed
  lastKey = key;
  stopTimer();
  if (s.phase === 'lobby') renderLobby(s);
  else if (s.phase === 'question') renderQuestion(s);
  else if (s.phase === 'reveal') renderReveal(s);
  else renderEnded(s);
}

send = live({
  onOpen: (s) => {
    const token = savedToken();
    if (token) s({ t: 'rejoin', pin, token });
    else if (!joined) renderJoin();
  },
  onStatus: (ok) => { conn.hidden = ok; },
  onMessage: (m) => {
    if (m.t === 'joined') {
      joined = true;
      pin = m.pin;
      localStorage.setItem(tokenKey(pin), m.token);
      history.replaceState(null, '', '/join?pin=' + pin);
    } else if (m.t === 'state') render(m);
    else if (m.t === 'error') {
      const form = app.querySelector('form');
      if (/PIN/.test(m.msg) || !form) {
        // wrong PIN: show the PIN field again so it can be fixed
        pin = '';
        joinError = m.msg; renderJoin(); joinError = '';
      } else {
        form.querySelector('.error').textContent = m.msg;
        form.querySelector('button').disabled = false;
      }
    }
    else if (m.t === 'gone') { localStorage.removeItem(tokenKey(pin)); joined = false; renderJoin(); }
    else if (m.t === 'kicked') { localStorage.removeItem(tokenKey(pin)); renderMessage('Removed', 'The host removed you from the game.'); }
    else if (m.t === 'closed') { localStorage.removeItem(tokenKey(pin)); renderMessage('Game closed', 'The host closed this game.'); }
  },
});
