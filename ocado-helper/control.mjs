// Pause and continue. Puts a small bar at the bottom of the Ocado window while a basket is
// being added, so you can stop the helper and use the page yourself.
const BINDING = '__foodPlannerHelper';

export function createControl({ log = console.log } = {}) {
  let paused = null;     // null, or the reason we're waiting
  let label = '';        // what the bar says; empty hides it
  let summary = '';      // shown when a basket is done, until you close it
  let waiting = false;   // the helper has actually stopped and is waiting
  let wake = [];
  const state = () => ({ label, paused, waiting, summary });

  const control = {
    state,
    setLabel(text) { label = text; if (text) summary = ''; },
    finish(text) { summary = text; },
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
      await context.exposeBinding(BINDING, ({ frame }, action) => {
        let from; try { from = new URL(frame.url()).origin; } catch {}
        if (from !== origin) return { label: '' };
        if (action === 'toggle') control.toggle();
        if (action === 'close') summary = '';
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
  let host, text, button;
  const build = () => {
    host = document.createElement('div');
    host.id = 'food-planner-bar';
    Object.assign(host.style, { position: 'fixed', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: '2147483647', display: 'flex', gap: '16px', alignItems: 'center', maxWidth: '92vw', boxSizing: 'border-box', padding: '12px 14px 12px 20px', borderRadius: '16px', color: '#fff', font: '600 16px/1.35 system-ui, sans-serif', boxShadow: '0 6px 28px rgba(0,0,0,.45)', pointerEvents: 'auto' });
    text = document.createElement('span');
    button = document.createElement('button');
    button.type = 'button';
    Object.assign(button.style, { font: 'inherit', padding: '10px 20px', borderRadius: '10px', border: '0', cursor: 'pointer', background: '#fff', color: '#222', flex: 'none' });
    button.addEventListener('click', () => ask(button.textContent === 'Close' ? 'close' : 'toggle'));
    // Keep Ocado's own pop-ups from treating a press on the bar as a click outside them.
    for (const type of ['pointerdown', 'mousedown', 'click']) host.addEventListener(type, e => e.stopPropagation());
    host.append(text, button);
  };
  const draw = s => {
    if (!s?.label && !s?.summary) { host?.remove(); return; }
    if (!host) build();
    const done = !s.label;
    Object.assign(text.style, { whiteSpace: 'pre-line', maxHeight: '60vh', overflowY: 'auto', fontWeight: done ? '400' : '600' });
    const stopped = !done && s.paused !== null;
    const words = done ? s.summary : !stopped ? s.label
      : s.paused ? 'Ocado needs an answer from you. Finish that, then press Continue.'
        : s.waiting ? 'Paused. The page is yours until you press Continue.' : 'Pausing after this item…';
    if (text.textContent !== words) text.textContent = words;
    button.textContent = done ? 'Close' : stopped ? 'Continue' : 'Pause';
    host.style.background = stopped ? '#b3410e' : '#2f5d43';
    if (!host.isConnected && document.body) document.body.append(host);
  };
  const ask = async action => { try { draw(await window[binding](action)); } catch { /* helper has stopped */ host?.remove(); } };
  const start = () => { ask('state'); setInterval(() => ask('state'), 700); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
