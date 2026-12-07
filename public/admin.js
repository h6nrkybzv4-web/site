const $ = (s) => document.querySelector(s);
const form = $('#qform');
const list = $('#list');
const msg = $('#msg');
let questions = [];
let editingId = null;

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (res.status === 401) { location.href = '/login'; throw new Error('Not logged in'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function flash(text, isError = false) {
  msg.textContent = text;
  msg.className = isError ? 'error' : 'ok';
}

function resetForm() {
  form.reset();
  editingId = null;
  $('#formTitle').textContent = 'New question';
  $('#cancel').hidden = true;
}

function startEdit(q) {
  editingId = q.id;
  form.elements.text.value = q.text;
  q.answers.forEach((a, i) => { form.elements['a' + i].value = a; });
  form.elements.correct.value = String(q.correct);
  form.elements.seconds.value = q.seconds;
  $('#formTitle').textContent = 'Edit question';
  $('#cancel').hidden = false;
  form.scrollIntoView({ behavior: 'smooth' });
}

function render() {
  list.replaceChildren();
  $('#count').textContent = questions.length;
  for (const q of questions) {
    const li = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = q.text;
    const answers = document.createElement('ul');
    q.answers.forEach((a, i) => {
      const item = document.createElement('li');
      item.textContent = a;
      if (i === q.correct) item.className = 'correct';
      answers.append(item);
    });
    const meta = document.createElement('small');
    meta.textContent = q.seconds + ' seconds';
    const edit = document.createElement('button');
    edit.type = 'button'; edit.className = 'ghost'; edit.textContent = 'Edit';
    edit.addEventListener('click', () => startEdit(q));
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'ghost danger'; del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!confirm('Delete this question?')) return;
      try {
        await api('/api/questions/' + q.id, { method: 'DELETE' });
        questions = questions.filter((x) => x.id !== q.id);
        if (editingId === q.id) resetForm();
        render();
      } catch (e) { flash(e.message, true); }
    });
    const row = document.createElement('div');
    row.className = 'row';
    row.append(edit, del);
    li.append(title, answers, meta, row);
    list.append(li);
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(form);
  const body = {
    text: f.get('text'),
    answers: [0, 1, 2, 3].map((i) => f.get('a' + i)),
    correct: Number(f.get('correct')),
    seconds: Number(f.get('seconds')),
  };
  try {
    if (editingId) {
      const updated = await api('/api/questions/' + editingId, { method: 'PUT', body: JSON.stringify(body) });
      questions = questions.map((q) => (q.id === editingId ? updated : q));
    } else {
      questions.push(await api('/api/questions', { method: 'POST', body: JSON.stringify(body) }));
    }
    resetForm();
    render();
    flash('Saved.');
  } catch (err) { flash(err.message, true); }
});

$('#cancel').addEventListener('click', () => { resetForm(); flash(''); });
$('#logout').addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/';
});

api('/api/questions').then((q) => { questions = q; render(); }).catch((e) => flash(e.message, true));

$('#startGame').addEventListener('click', async () => {
  try {
    const g = await api('/api/game');
    if (g.active && g.phase !== 'ended') {
      // a game is already running: go back to it instead of replacing it
      location.href = '/host';
      return;
    }
    if (!questions.length) { flash('Add at least one question before starting a game.', true); return; }
    await api('/api/game', { method: 'POST' });
    location.href = '/host';
  } catch (e) { flash(e.message, true); }
});
