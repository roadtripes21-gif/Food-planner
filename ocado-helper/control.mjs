// Pause and continue. Puts a small bar at the bottom of the Ocado window while a basket is
// being added, so you can stop the helper and use the page yourself.
const BINDING = '__foodPlannerHelper';

export function createControl({ log = console.log } = {}) {
  let paused = null;     // null, or the reason we're waiting
  let label = '';        // what the bar says; empty hides it
  let summary = null;    // { top, choices, rest } shown when a basket is done, until you close it
  let onSwap = null;     // called with the keys of the choices you ticked
  let waiting = false;   // the helper has actually stopped and is waiting
  let wake = [];
  const state = () => ({ label, paused, waiting, summary });

  const control = {
    state,
    setLabel(text) { label = text; if (text) summary = null; },
    /** Shows the summary, with a tick box beside each choice if `swap` can be called with the ticked keys. */
    finish(parts, swap = null) { summary = { ...parts, canSwap: !!swap }; onSwap = swap; },
    pause(reason = '') { if (paused === null) paused = reason; },
    resume() {
      if (paused === null) return;
      paused = null;
      wake.forEach(f => f()); wake = [];
    },
    toggle() { if (paused === null) control.pause(); else control.resume(); },
    /** Returns straight away, unless paused: then it returns once you press Continue. */
    async gate({ onPause } = {}) {
      while (paused !== null) {
        waiting = true;
        log(paused
          ? `\n\x07>>> OCADO IS ASKING YOU SOMETHING: "${paused}"\n>>> Deal with it in the Ocado window, then press Continue at the bottom of that window (or press Enter here).`
          : '\n>>> Paused. Press Continue at the bottom of the Ocado window (or press Enter here) to carry on.');
        try { onPause?.(paused); } catch {}
        await new Promise(r => wake.push(r));
        waiting = false;
        log('Carrying on.');
      }
    },
    /** Shows the bar on every page of the shop opened in this browser. */
    async attach(context, baseUrl) {
      const origin = new URL(baseUrl).origin;
      await context.exposeBinding(BINDING, ({ frame }, action, keys) => {
        let from; try { from = new URL(frame.url()).origin; } catch {}
        if (from !== origin) return { label: '' };
        if (action === 'toggle') control.toggle();
        if (action === 'close') summary = null;
        if (action === 'swap' && summary && onSwap && Array.isArray(keys)) {
          const ticked = summary.choices.map(c => c.key).filter(k => keys.includes(k));
          if (ticked.length) { summary = null; onSwap(ticked); }
        }
        return state();
      });
      await context.addInitScript(bar, { binding: BINDING, origin });
    },
  };
  return control;
}

// Runs inside the page. Only draws the bar and reports presses of its button.
function bar({ binding, origin }) {
  if (window.top !== window || location.origin !== origin) return;
  let host, text, button, report, shown = '';
  const build = () => {
    host = document.createElement('div');
    host.id = 'food-planner-bar';
    Object.assign(host.style, { position: 'fixed', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: '2147483647', display: 'flex', gap: '16px', alignItems: 'center', maxWidth: '92vw', boxSizing: 'border-box', padding: '12px 14px 12px 20px', borderRadius: '16px', color: '#fff', font: '600 16px/1.35 system-ui, sans-serif', boxShadow: '0 6px 28px rgba(0,0,0,.45)', pointerEvents: 'auto' });
    text = document.createElement('span');
    button = document.createElement('button');
    button.type = 'button';
    Object.assign(button.style, { font: 'inherit', padding: '10px 20px', borderRadius: '10px', border: '0', cursor: 'pointer', background: '#fff', color: '#222', flex: 'none' });
    button.addEventListener('click', () => ask('toggle'));
    // Keep Ocado's own pop-ups from treating a press on the bar as a click outside them.
    for (const type of ['pointerdown', 'mousedown', 'click']) host.addEventListener(type, e => e.stopPropagation());
    host.append(text, button);
  };
  const el = (tag, style, props = {}) => { const e = Object.assign(document.createElement(tag), props); Object.assign(e.style, style); return e; };
  // The summary, with a tick box beside each dearer choice. Only redrawn when it changes, so ticks stay put.
  const drawReport = sum => {
    const now = JSON.stringify(sum);
    if (now === shown && report.isConnected) return;
    shown = now;
    report?.remove();
    const press = { font: '600 16px system-ui, sans-serif', padding: '10px 20px', borderRadius: '10px', border: '0', cursor: 'pointer', background: '#fff', color: '#222' };
    report = el('div', { position: 'fixed', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: '2147483647', width: 'min(680px, 92vw)', maxHeight: '75vh', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', padding: '18px 20px', borderRadius: '16px', color: '#fff', background: '#2f5d43', font: '400 16px/1.4 system-ui, sans-serif', boxShadow: '0 6px 28px rgba(0,0,0,.45)', textAlign: 'left' }, { id: 'food-planner-report' });
    for (const type of ['pointerdown', 'mousedown', 'click']) report.addEventListener(type, e => e.stopPropagation());
    const words = el('div', { overflowY: 'auto', minHeight: '0' });
    const para = t => el('div', { whiteSpace: 'pre-line', margin: '0 0 10px' }, { textContent: t });
    words.append(para(sum.top));
    const boxes = [];
    for (const c of sum.choices) {
      if (!sum.canSwap) { words.append(para(`• ${c.text}`)); continue; }
      const row = el('label', { display: 'flex', gap: '12px', alignItems: 'flex-start', padding: '8px 0', cursor: 'pointer' });
      const box = el('input', { width: '22px', height: '22px', margin: '0', flex: 'none', appearance: 'auto', accentColor: '#c8532d' }, { type: 'checkbox', value: String(c.key) });
      boxes.push(box);
      row.append(box, el('span', {}, { textContent: c.text }));
      words.append(row);
    }
    if (sum.rest) words.append(el('div', { whiteSpace: 'pre-line', margin: '10px 0 0' }, { textContent: sum.rest }));
    const foot = el('div', { display: 'flex', gap: '12px', marginTop: '14px', justifyContent: 'flex-end', flex: 'none' });
    if (boxes.length) {
      const swap = el('button', { ...press, opacity: '.5' }, { type: 'button', textContent: 'Tick any to swap', disabled: true });
      const ticked = () => boxes.filter(b => b.checked).map(b => Number(b.value));
      words.addEventListener('change', () => {
        const n = ticked().length;
        swap.disabled = !n;
        swap.style.opacity = n ? '1' : '.5';
        swap.textContent = n ? `Confirm: swap ${n} ${n === 1 ? 'item' : 'items'}` : 'Tick any to swap';
      });
      swap.addEventListener('click', () => ask('swap', ticked()));
      foot.append(swap);
    }
    const close = el('button', press, { type: 'button', textContent: 'Close' });
    close.addEventListener('click', () => ask('close'));
    foot.append(close);
    report.append(words, foot);
    document.body?.append(report);
  };
  const draw = s => {
    if (s?.summary && !s.label) { host?.remove(); drawReport(s.summary); return; }
    report?.remove(); shown = '';
    if (!s?.label) { host?.remove(); return; }
    if (!host) build();

    const stopped = s.paused !== null;
    text.textContent = !stopped ? s.label
      : s.paused ? 'Ocado needs an answer from you. Finish that, then press Continue.'
        : s.waiting ? 'Paused. The page is yours until you press Continue.' : 'Pausing after this item…';
    button.textContent = stopped ? 'Continue' : 'Pause';
    host.style.background = stopped ? '#b3410e' : '#2f5d43';
    if (!host.isConnected && document.body) document.body.append(host);
  };
  const ask = async (action, keys) => { try { draw(await window[binding](action, keys)); } catch { /* helper has stopped */ host?.remove(); report?.remove(); } };
  const start = () => { ask('state'); setInterval(() => ask('state'), 700); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
