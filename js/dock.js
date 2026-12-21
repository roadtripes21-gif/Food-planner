// The timers on screen: a small panel that stays put on every page, the alarm, and keeping the screen awake.
import { createTimers, clock } from './timers.js';

const KEY = 'food-planner:timers';
export const timers = createTimers({
  load: () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } },
  save: list => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} },
});

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TITLE = document.title;
let el, shape = '', onChange = () => {};

// ---------- sound ----------
let audio = null, ringing = null;
/** Browsers only allow sound after a tap, so call this from one. */
export function unlockSound() {
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state !== 'running') audio.resume(); } catch {}
}
function beep() {
  if (audio?.state === 'running') {
    for (const [i, f] of [880, 1175, 880, 1175].entries()) {
      const at = audio.currentTime + i * 0.2;
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
      osc.connect(gain).connect(audio.destination);
      osc.start(at); osc.stop(at + 0.18);
    }
  }
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
}
const calling = () => timers.list().filter(t => t.state === 'done' || t.state === 'ready');
function ring() {
  clearInterval(ringing);
  beep();
  let n = 0;
  ringing = setInterval(() => { if (!calling().length || ++n > 30) { clearInterval(ringing); ringing = null; } else beep(); }, 2000);
}

// ---------- screen awake ----------
let lock = null;
async function keepAwake() {
  const want = timers.list().length > 0 && document.visibilityState === 'visible';
  try {
    if (want && !lock) { lock = await navigator.wakeLock?.request('screen') || null; lock?.addEventListener('release', () => { lock = null; }); }
    else if (!want && lock) { const l = lock; lock = null; await l.release(); }
  } catch { lock = null; }
}

// ---------- panel ----------
function describe(t) {
  if (t.state === 'waiting') return 'Start this in';
  if (t.state === 'ready') return 'Time to start this';
  if (t.state === 'done') return 'Time’s up';
  return t.state === 'paused' ? 'Paused' : '';
}
function row(t) {
  const btn = (act, text, label) => `<button data-t="${t.id}" data-tact="${act}" aria-label="${esc(label)}: ${esc(t.label)}">${text}</button>`;
  const alert = t.state === 'done' || t.state === 'ready';
  return `<div class="trow ${alert ? 'alert' : ''}" ${alert ? 'role="alert"' : ''}>
    <a class="tl" href="#/recipe/${encodeURIComponent(t.recipe)}"><b>${esc(t.label)}</b><small>${esc([describe(t), t.step === 'meal' ? '' : `Step ${t.step + 1}`, t.title].filter(Boolean).join(' · '))}</small></a>
    <span class="tc" data-clock="${t.id}"></span>
    ${t.state === 'ready' ? btn('start', 'Start', 'Start') : ''}
    ${t.state === 'waiting' ? btn('start', 'Now', 'Start now') : ''}
    ${t.state !== 'ready' && t.state !== 'waiting' ? btn('more', '+1', 'Add a minute') : ''}
    ${t.state === 'running' ? btn('toggle', '❚❚', 'Pause') : t.state === 'paused' ? btn('toggle', '▶', 'Carry on') : ''}
    ${btn('remove', t.state === 'done' ? 'Stop' : '✕', t.state === 'done' ? 'Stop' : 'Cancel')}</div>`;
}

export function refreshTimers() {
  const list = [...timers.list()].sort((a, b) => timers.left(a) - timers.left(b));
  const now = list.map(t => t.id + t.state).join();
  if (now !== shape) {
    shape = now;
    el.innerHTML = list.map(row).join('');
    el.hidden = !list.length;
    document.documentElement.style.setProperty('--dock', list.length ? `${el.offsetHeight + 10}px` : '0px');
    keepAwake();
    onChange();
  }
  // Clocks anywhere on the page, including the buttons in a recipe's method
  for (const c of document.querySelectorAll('[data-clock]')) {
    const t = timers.find(c.dataset.clock);
    if (t) { const text = t.state === 'done' ? '0:00' : clock(timers.left(t)); if (c.textContent !== text) c.textContent = text; }
  }
  const next = list.find(t => t.state === 'running');
  document.title = calling().length ? `⏰ ${calling()[0].label}` : next ? `${clock(timers.left(next))} ${next.label}` : TITLE;
}

function tick() {
  if (timers.tick().length) ring();
  refreshTimers();
}

export function startDock(changed) {
  onChange = changed;
  el = document.createElement('section');
  el.id = 'dock';
  el.setAttribute('aria-label', 'Timers');
  el.hidden = true;
  document.body.appendChild(el);
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-tact]');
    if (!b) return;
    unlockSound();
    const { t: id, tact: a } = b.dataset;
    if (a === 'start') timers.start(id);
    else if (a === 'toggle') timers.toggle(id);
    else if (a === 'more') timers.extend(id, 60000);
    else if (a === 'remove') timers.remove(id);
    refreshTimers();
  });
  document.addEventListener('visibilitychange', () => { keepAwake(); if (document.visibilityState === 'visible') tick(); });
  // Browsers slow down timers in background tabs, but not in a worker.
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 500)'], { type: 'text/javascript' })));
    w.onmessage = tick;
    w.onerror = () => setInterval(tick, 500);
  } catch { setInterval(tick, 500); }
  tick();
}
