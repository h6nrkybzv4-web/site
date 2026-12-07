const app = document.querySelector('#app');
const conn = document.querySelector('#conn');
const params = new URLSearchParams(location.search);
let pin = (params.get('pin') || '').replace(/\D/g, '').slice(0, 6);
let screen = ''; // which screen is showing: join | selfie | lobby | question | reveal | ended | message
let stopTimer = () => {};
let lastKey = '';
let send;
const draft = { nick: '', photo: null }; // what the player has entered so far (kept if joining fails)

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

// Player photo (selfie) or their initials when they skipped it.
function avatar(p, size) {
  const cls = 'avatar' + (size ? ' ' + size : '');
  if (p.photo) return h('img', { class: cls, src: p.photo, alt: '' });
  const initials = p.nick.split(' ').map((w) => [...w][0] || '').join('').slice(0, 2).toUpperCase();
  return h('span', { class: cls + ' initials', 'aria-hidden': 'true' }, initials || '?');
}

// ---------- step 1: name ----------
function renderJoin(error = '') {
  lastKey = '';
  const err = h('p', { class: 'error', role: 'alert' }, error);
  const pinInput = h('input', { class: 'input', name: 'pin', inputmode: 'numeric', autocomplete: 'off', maxlength: 7, placeholder: '123 456', required: true });
  const nickInput = h('input', { class: 'input', name: 'nick', maxlength: 20, autocomplete: 'nickname', autocapitalize: 'words', enterkeyhint: 'next', placeholder: 'Your name', required: true });
  nickInput.value = draft.nick;
  const form = h('form', { class: 'panel auth' },
    h('div', { class: 'auth-head' }, h('h1', {}, 'Join game')),
    pin
      ? h('p', { class: 'muted small' }, 'Game PIN ', h('strong', {}, fmtPin(pin)))
      : h('label', { class: 'field' }, 'Game PIN', pinInput),
    h('label', { class: 'field' }, 'Your name', nickInput),
    h('button', { class: 'btn primary', type: 'submit' }, 'Next: take a selfie'),
    err,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = pin || pinInput.value.replace(/\D/g, '');
    if (p.length !== 6) { err.textContent = 'The PIN has 6 digits.'; return; }
    if (!nickInput.value.trim()) { err.textContent = 'Type your name.'; return; }
    pin = p;
    draft.nick = nickInput.value;
    renderSelfie();
  });
  show('join', form);
  if (!error || pin) (pin ? nickInput : pinInput).focus();
}

// ---------- step 2: selfie ----------
// Shrinks the photo to a 320×320 square JPEG (about 20–40 KB) before sending it.
function toSquareJpeg(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 320;
      canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 320, 320);
      URL.revokeObjectURL(url);
      let quality = 0.82;
      let data = canvas.toDataURL('image/jpeg', quality);
      while (data.length > 80000 && quality > 0.4) { quality -= 0.1; data = canvas.toDataURL('image/jpeg', quality); }
      resolve(data);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that photo.')); };
    img.src = url;
  });
}

function renderSelfie(error = '') {
  const err = h('p', { class: 'error', role: 'alert' }, error);
  // capture="user" opens the front camera on phones; on computers it opens a file picker.
  const fileInput = h('input', { type: 'file', accept: 'image/*', capture: 'user', class: 'visually-hidden', id: 'selfieInput' });
  const preview = draft.photo
    ? h('img', { class: 'selfie-preview', src: draft.photo, alt: 'Your selfie' })
    : h('label', { class: 'selfie-preview empty', for: 'selfieInput' }, h('span', { class: 'cam' }, '📷'), h('span', { class: 'small' }, 'Tap to take a selfie'));
  const joinBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => join(true) }, 'Join game');
  const takeBtn = h('label', { class: 'btn ' + (draft.photo ? 'ghost' : 'primary'), for: 'selfieInput' }, draft.photo ? 'Retake' : 'Take selfie');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      draft.photo = await toSquareJpeg(file);
      renderSelfie();
    } catch (e) { renderSelfie(e.message); }
  });
  show('selfie', h('div', { class: 'panel auth selfie' },
    h('div', { class: 'auth-head' },
      h('h1', {}, 'Your photo'),
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Back', onclick: () => renderJoin() }, '←'),
    ),
    h('p', { class: 'muted small' }, 'Everyone will see it above your name, ', h('strong', {}, draft.nick.trim()), '.'),
    preview,
    fileInput,
    h('div', { class: 'selfie-actions' }, takeBtn, draft.photo && joinBtn),
    h('button', { class: 'linkbtn', type: 'button', onclick: () => join(false) }, 'Skip, join without a photo'),
    err,
  ));
}

function join(withPhoto) {
  app.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  send({ t: 'join', pin, nick: draft.nick, photo: withPhoto ? draft.photo : null });
}

// ---------- in the game ----------
function renderMessage(title, text) {
  lastKey = '';
  show('message', h('section', { class: 'pcenter' },
    h('h1', { class: 'title' }, title),
    h('p', { class: 'muted' }, text),
    h('a', { class: 'btn primary', href: '/join' }, 'Join a game'),
  ));
}

const header = (s) => h('div', { class: 'phead' },
  h('span', { class: 'me' }, avatar(s.me, 'sm'), h('span', { class: 'nick' }, s.me.nick)),
  h('span', { class: 'score' }, s.me.score + ' pts'),
);

function renderLobby(s) {
  show('lobby', header(s), h('section', { class: 'pcenter' },
    h('p', { class: 'eyebrow' }, "You're in!"),
    h('h1', { class: 'title' }, 'Waiting for the host to start…'),
    h('p', { class: 'muted small' }, s.players.length + (s.players.length === 1 ? ' player' : ' players') + ' in the lobby'),
    h('div', { class: 'people small-people' }, s.players.map((p) => h('span', { class: 'pcardx' + (p.nick === s.me.nick ? ' me' : '') },
      avatar(p), h('span', { class: 'pname' }, p.nick)))),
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
    q.audio && h('p', { class: 'now-playing' }, h('span', { class: 'eq' }, h('i'), h('i'), h('i')), 'Listen to the song on the big screen'),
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
    q.audio && q.audio.title && h('p', { class: 'muted small' }, '♪ ', h('strong', {}, q.audio.title), ' – ' + q.audio.artist),
    h('p', { class: 'muted' }, 'You are ', h('strong', {}, ordinal(r.rank)), ' of ' + r.of),
    h('p', { class: 'muted small' }, q.index + 1 < q.total ? 'Next question coming up…' : 'Final results coming up…'),
  ));
}

function renderEnded(s) {
  const r = s.result;
  show('ended', header(s), h('section', { class: 'pcenter' },
    h('p', { class: 'eyebrow' }, 'Game over'),
    avatar(s.me, 'lg'),
    h('h1', { class: 'title' }, 'You finished ' + ordinal(r.rank)),
    h('p', { class: 'muted' }, s.me.score + ' points'),
    h('ol', { class: 'board' }, s.podium.map((p, i) => h('li', { class: p.nick === s.me.nick ? 'me' : '' },
      h('span', { class: 'rank' }, i + 1), avatar(p, 'sm'), h('span', { class: 'nick' }, p.nick), h('span', { class: 'score' }, p.score)))),
    h('a', { class: 'btn ghost', href: '/join' }, 'Play again'),
  ));
}

function render(s) {
  // Rebuild only when something this player can see has changed (keeps the timer smooth).
  const key = s.phase === 'lobby' ? 'lobby|' + s.players.map((p) => p.nick + (p.photo || '')).join('|')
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
    else if (screen === 'join' || screen === 'selfie') {
      // Keep what they've entered, but make the buttons usable again
      // (a "Join" tap may have been lost while the connection was down).
      app.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    } else if (screen !== 'message' && screen !== 'ended') renderJoin();
  },
  onStatus: (ok) => { conn.hidden = ok; },
  onMessage: (m) => {
    if (m.t === 'joined') {
      pin = m.pin;
      localStorage.setItem(tokenKey(pin), m.token);
      history.replaceState(null, '', '/join?pin=' + pin);
    } else if (m.t === 'state') render(m);
    else if (m.t === 'error') {
      if (/PIN/.test(m.msg)) { pin = ''; renderJoin(m.msg); } // wrong PIN: show the PIN field again
      else if (/photo/.test(m.msg)) { draft.photo = null; renderSelfie(m.msg); }
      else renderJoin(m.msg); // e.g. name taken: back to the name, everything else kept
    } else if (m.t === 'gone') { forget(); renderJoin(); }
    else if (m.t === 'kicked') { forget(); renderMessage('Removed', 'The host removed you from the game.'); }
    else if (m.t === 'closed') {
      forget();
      if (screen !== 'ended') renderMessage('Game closed', 'The host closed this game.'); // keep final results on screen
    }
  },
});
