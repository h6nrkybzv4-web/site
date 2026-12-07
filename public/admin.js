const $ = (s) => document.querySelector(s);
const form = $('#qform');
const list = $('#list');
const msg = $('#msg');
let questions = [];
let editingId = null;
let audio = null; // song clip attached to the question being edited: { url, title, artist, artwork }

// ---------- sound (guess the song) ----------
const songPicked = $('#songPicked');
const songSearch = $('#songSearch');
const songResults = $('#songResults');
const songQuery = $('#songQuery');
const player = new Audio();
let playingBtn = null;

function stopPreview() {
  player.pause();
  if (playingBtn) playingBtn.textContent = '▶';
  playingBtn = null;
}
function togglePreview(url, btn) {
  if (playingBtn === btn) return stopPreview();
  stopPreview();
  player.src = url;
  player.play().then(() => { btn.textContent = '■'; playingBtn = btn; }).catch(() => flash('Could not play this clip.', true));
}
player.addEventListener('ended', stopPreview);

const songRow = (song, ...buttons) => h('div', { class: 'song' },
  song.artwork ? h('img', { src: song.artwork, alt: '', width: 48, height: 48 }) : h('span', { class: 'song-art' }, '♪'),
  h('span', { class: 'song-meta' }, h('strong', {}, song.title), h('span', { class: 'muted small' }, song.artist)),
  ...buttons,
);
const playBtn = (song) => {
  const b = h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': 'Play preview', onclick: () => togglePreview(song.url, b) }, '▶');
  return b;
};

function setAudio(song) {
  stopPreview();
  audio = song;
  songResults.hidden = true;
  songResults.replaceChildren();
  songSearch.hidden = !!song;
  songPicked.hidden = !song;
  if (!song) { songPicked.replaceChildren(); return; }
  songPicked.replaceChildren(songRow(song,
    playBtn(song),
    h('button', { type: 'button', class: 'btn ghost sm danger', onclick: () => setAudio(null) }, 'Remove'),
  ));
}

function useSong(song) {
  setAudio(song);
  // Helpful defaults for a new guess-the-song question
  if (!form.elements.text.value.trim()) form.elements.text.value = 'Which song is this?';
  const empty = [0, 1, 2, 3].every((i) => !form.elements['a' + i].value.trim());
  if (empty) {
    const slot = Math.floor(Math.random() * 4); // don't always put the right answer first
    form.elements['a' + slot].value = song.title.slice(0, 100);
    form.elements.correct.value = String(slot);
    flash('Song added. Fill in three wrong answers.');
  }
  if (form.elements.seconds.value === '20') form.elements.seconds.value = '30'; // the clips are 30 seconds
}

async function searchSongs() {
  const q = songQuery.value.trim();
  if (!q) return;
  stopPreview();
  songResults.hidden = false;
  songResults.replaceChildren(h('li', { class: 'muted small' }, 'Searching…'));
  try {
    const songs = await api('/api/music/search?q=' + encodeURIComponent(q));
    songResults.replaceChildren(...(songs.length
      ? songs.map((song) => h('li', {}, songRow(song,
          playBtn(song),
          h('button', { type: 'button', class: 'btn primary sm', onclick: () => useSong(song) }, 'Use'),
        )))
      : [h('li', { class: 'muted small' }, 'No songs found. Try other words.')]));
  } catch (e) {
    songResults.replaceChildren(h('li', { class: 'error' }, e.message));
  }
}
$('#songGo').addEventListener('click', searchSongs);
songQuery.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchSongs(); } });

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
  });
  if (res.status === 401) { location.href = '/login'; throw new Error('Not logged in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

let flashTimer;
function flash(text, isError = false) {
  msg.textContent = text;
  msg.className = 'status ' + (isError ? 'err' : 'ok');
  clearTimeout(flashTimer);
  if (text && !isError) flashTimer = setTimeout(() => { msg.textContent = ''; }, 2500);
}

function resetForm() {
  form.reset();
  editingId = null;
  setAudio(null);
  songQuery.value = '';
  $('#formTitle').textContent = 'New question';
  $('#cancel').hidden = true;
  render();
}

function startEdit(q) {
  editingId = q.id;
  form.elements.text.value = q.text;
  q.answers.forEach((a, i) => { form.elements['a' + i].value = a; });
  form.elements.correct.value = String(q.correct);
  form.elements.seconds.value = q.seconds;
  setAudio(q.audio || null);
  $('#formTitle').textContent = 'Edit question';
  $('#cancel').hidden = false;
  flash('');
  render();
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  form.elements.text.focus({ preventScroll: true });
}

async function remove(q) {
  if (!confirm('Delete this question?\n\n' + q.text)) return;
  try {
    await api('/api/questions/' + q.id, { method: 'DELETE' });
    questions = questions.filter((x) => x.id !== q.id);
    if (editingId === q.id) resetForm(); else render();
  } catch (e) { flash(e.message, true); }
}

function render() {
  $('#count').textContent = questions.length;
  if (!questions.length) {
    list.replaceChildren(h('li', { class: 'empty muted' }, 'No questions yet. Write your first one on the left.'));
    return;
  }
  list.replaceChildren(...questions.map((q, n) => h('li', { class: 'qcard' + (q.id === editingId ? ' editing' : '') },
    h('div', { class: 'qcard-top' },
      h('span', { class: 'qcard-num' }, n + 1),
      h('span', { class: 'qcard-text' }, q.text),
      h('span', { class: 'qcard-time' }, q.seconds + ' s'),
    ),
    q.audio && h('p', { class: 'qcard-song muted small' }, '♪ ', q.audio.title + ' – ' + q.audio.artist),
    h('ul', { class: 'mini-answers' }, q.answers.map((a, i) => h('li', { class: i === q.correct ? 'right' : '' },
      h('span', { class: 'letter c' + i }, LETTERS[i]), h('span', {}, a)))),
    h('div', { class: 'qcard-actions' },
      h('button', { type: 'button', class: 'btn ghost sm', onclick: () => startEdit(q) }, 'Edit'),
      h('button', { type: 'button', class: 'btn ghost sm danger', onclick: () => remove(q) }, 'Delete'),
    ),
  )));
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(form);
  const body = {
    text: f.get('text'),
    answers: [0, 1, 2, 3].map((i) => f.get('a' + i)),
    correct: Number(f.get('correct')),
    seconds: Number(f.get('seconds')),
    audio,
  };
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    if (editingId) {
      const updated = await api('/api/questions/' + editingId, { method: 'PUT', body: JSON.stringify(body) });
      questions = questions.map((q) => (q.id === editingId ? updated : q));
    } else {
      questions.push(await api('/api/questions', { method: 'POST', body: JSON.stringify(body) }));
    }
    resetForm();
    flash('Saved.');
    form.elements.text.focus();
  } catch (err) { flash(err.message, true); }
  button.disabled = false;
});

$('#cancel').addEventListener('click', () => { resetForm(); flash(''); });

$('#logout').addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/';
});

$('#startGame').addEventListener('click', async () => {
  try {
    const g = await api('/api/game');
    if (g.active && g.phase !== 'ended') { location.href = '/host'; return; } // resume the running game
    if (!questions.length) { flash('Add at least one question before starting a game.', true); return; }
    await api('/api/game', { method: 'POST' });
    location.href = '/host';
  } catch (e) { flash(e.message, true); }
});

api('/api/questions').then((q) => { questions = q; render(); }).catch((e) => flash(e.message, true));
