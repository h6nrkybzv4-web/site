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
