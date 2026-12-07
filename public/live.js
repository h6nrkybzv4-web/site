// Shared helpers for the live game pages.

// Tiny DOM builder: h('div', { class: 'x', onclick: fn }, 'text', childNode)
// Text is always inserted as text (never HTML), so nicknames can't inject markup.
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

// WebSocket that reconnects by itself. onOpen runs after every (re)connect.
function live({ onOpen, onMessage, onStatus }) {
  let ws;
  let delay = 500;
  function open() {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = () => { delay = 500; onStatus && onStatus(true); onOpen(send); };
    ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data), send); } catch (err) { console.error(err); } };
    ws.onclose = () => {
      onStatus && onStatus(false);
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 5000);
    };
  }
  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
  open();
  return send;
}

// Countdown shown from the server's "remainingMs". Returns a stop function.
function countdown(el, remainingMs, onTick) {
  const end = performance.now() + remainingMs;
  function tick() {
    const left = Math.max(0, end - performance.now());
    el.textContent = Math.ceil(left / 1000);
    if (onTick) onTick(left);
  }
  tick();
  const id = setInterval(tick, 200);
  return () => clearInterval(id);
}

const LETTERS = ['A', 'B', 'C', 'D'];

// One shared <audio> player for song clips. Browsers only allow sound after the
// user has clicked on the page, so unlock() must run inside a click handler.
const sound = (() => {
  const el = new Audio();
  el.preload = 'auto';
  let unlocked = false;
  let wanted = null; // { url, startedAt, offset } – clip that should be playing now

  // A tiny silent WAV, played once on the first click to unlock audio (needed on iPhone/iPad).
  function silentWav() {
    const n = 800, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    str(36, 'data'); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    let bin = ''; new Uint8Array(buf).forEach((b) => { bin += String.fromCharCode(b); });
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  function start() {
    if (!wanted) return Promise.resolve();
    if (el.src !== wanted.url) el.src = wanted.url;
    const offset = wanted.offset + (performance.now() - wanted.startedAt) / 1000;
    try { el.currentTime = Math.max(0, offset); } catch {}
    return el.play();
  }

  return {
    get unlocked() { return unlocked; },
    unlock() {
      if (unlocked) return Promise.resolve();
      el.src = silentWav();
      return el.play().then(() => { unlocked = true; el.pause(); return start(); });
    },
    // Play url from `offset` seconds. Resolves false if the browser blocked it (needs a click first).
    play(url, offset = 0) {
      wanted = { url, offset, startedAt: performance.now() };
      return start().then(() => true, () => false);
    },
    stop() { wanted = null; el.pause(); },
    get playing() { return !el.paused && !!wanted; },
    get position() { return el.currentTime; },
  };
})();
