// Cooking timers: the list and its rules. No screen or sound here (see dock.js), so it can be tested.
// A timer is { id, recipe, step, label, total, state, at?, left? }, times in milliseconds:
//   waiting: goes off at `at` to say "start this now"      ready: has said so, waiting for you to press Start
//   running: ends at `at`      paused: `left` remaining      done: finished, until you dismiss it

export function createTimers({ load = () => [], save = () => {}, now = Date.now, newId = () => Math.random().toString(36).slice(2) } = {}) {
  let list = load().filter(t => t && t.id && t.state && t.total > 0);
  const changed = () => save(list);
  const find = id => list.find(t => t.id === id);
  const api = {
    list: () => list,
    find,
    forStep: (recipe, step, n) => list.find(t => t.recipe === recipe && t.step === step && t.n === n),
    left(t) {
      if (t.state === 'running' || t.state === 'waiting') return Math.max(0, t.at - now());
      return t.state === 'paused' ? t.left : t.state === 'ready' ? t.total : 0;
    },
    /** delay: start it later (in ms); otherwise it starts now. Replaces an earlier timer for the same step. */
    add({ recipe, step, n = 0, label, title = '', total, delay = 0 }) {
      list = list.filter(t => !(t.recipe === recipe && t.step === step && t.n === n));
      const t = { id: newId(), recipe, step, n, label, title, total, state: delay > 0 ? 'waiting' : 'running', at: now() + (delay > 0 ? delay : total) };
      list.push(t);
      changed();
      return t;
    },
    start(id) { const t = find(id); if (t) { t.state = 'running'; t.at = now() + t.total; changed(); } },
    toggle(id) {
      const t = find(id);
      if (!t) return;
      if (t.state === 'running') { t.left = api.left(t); t.state = 'paused'; }
      else if (t.state === 'paused') { t.at = now() + t.left; t.state = 'running'; }
      changed();
    },
    /** Add time. A finished timer starts again with it. */
    extend(id, ms) {
      const t = find(id);
      if (!t) return;
      if (t.state === 'paused') t.left += ms;
      else if (t.state === 'done') { t.state = 'running'; t.at = now() + ms; }
      else if (t.state === 'running' || t.state === 'waiting') t.at += ms;
      changed();
    },
    remove(id) { list = list.filter(t => t.id !== id); changed(); },
    /** Moves on any that are due, and returns them. */
    tick() {
      const due = list.filter(t => (t.state === 'running' || t.state === 'waiting') && t.at <= now());
      for (const t of due) t.state = t.state === 'running' ? 'done' : 'ready';
      if (due.length) changed();
      return due;
    },
    /** How long to wait so that `total` ends at the same moment as running timer t (0 if there isn't time). */
    delayToFinishWith: (t, total) => Math.max(0, api.left(t) - total),
  };
  return api;
}

export function clock(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
