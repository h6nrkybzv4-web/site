const dialog = document.querySelector('#loginDialog');
document.querySelector('#openLogin').addEventListener('click', () => {
  dialog.showModal();
  dialog.querySelector('input[name=username]').focus();
});
document.querySelector('#closeLogin').addEventListener('click', () => dialog.close());
// Close when clicking the dark area outside the form
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
