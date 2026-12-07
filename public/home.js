const dialog = document.querySelector('#loginDialog');
const openBtn = document.querySelector('#openLogin');

openBtn.addEventListener('click', () => {
  dialog.showModal();
  dialog.querySelector('input[name=username]').focus();
});
document.querySelector('#closeLogin').addEventListener('click', () => dialog.close());
// Close when clicking the dark area outside the form
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

// Already logged in? Show a link to the admin page instead of the login button.
fetch('/api/me').then((r) => r.json()).then((me) => {
  if (me.admin) {
    openBtn.hidden = true;
    document.querySelector('#adminLink').hidden = false;
  }
}).catch(() => {});
