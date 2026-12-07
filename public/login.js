const form = document.querySelector('#login');
const err = document.querySelector('#err');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.textContent = '';
  const f = new FormData(form);
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: f.get('username'), password: f.get('password') }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) location.href = '/admin';
    else err.textContent = data.error || 'Login failed';
  } catch {
    err.textContent = 'Could not reach the server.';
  }
});
