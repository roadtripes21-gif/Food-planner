// A tiny stand-in for ocado.com, using the same markup hooks as the real site (checked 21 Dec 2026).
// It lets the helper be tested without touching a real account or trolley.
import http from 'node:http';

const shell = (isLoggedIn, body) => `<!doctype html><title>Fake Ocado</title>
<header>${isLoggedIn
    ? '<button id="account-button" data-test="account-dropdown-button">Ed</button>'
    : '<button data-test="login-dropdown-button">Log in</button>'}</header>
<main>${body}</main><script>window.__INITIAL_STATE__={session:{isLoggedIn:${isLoggedIn}}}</script>`;

const tile = (id, name, { featured = false, inTrolley = 0, soldOut = false, heading = false, size = '500g', price = '£2.00' } = {}) => `
<div data-test="fop-wrapper:${id}">${featured ? '<span>Featured</span><span>This is a featured product.</span>' : ''}
  <a data-test="fop-product-link" href="/products/x/${id}"><h3 data-test="fop-title">${name}</h3></a>
  ${heading ? '<div data-test="breadcrumb-header">Aisle</div>' : ''}<div data-test="fop-size"><span>${size}</span></div><span data-test="fop-price">${price}</span>
  <button aria-label="Add ${name} to list">list</button>
  <div class="c" data-name="${name}" data-q="${inTrolley}">${soldOut ? 'Out of stock' : '<button data-test="counter-button" data-synthetics="add-button">Add</button>'}</div></div>`;

const COUNTER = `<script>
const draw=c=>{const q=+c.dataset.q,n=c.dataset.name;if(c.textContent.trim()==='Out of stock')return;
c.innerHTML=q>0?'<button data-test="counter:decrement">-</button><input data-test="quantity-in-basket" type="number" value="'+q+'"><button data-test="counter:increment" data-synthetics="add-button" aria-label="Increase quantity of '+n+' in trolley">+</button>'
:'<button data-test="counter-button" data-synthetics="add-button" aria-label="Add '+n+' to trolley">Add</button>';
c.querySelector('[data-test="counter:decrement"]')?.addEventListener('click',()=>setTimeout(()=>{c.dataset.q=q-1;fetch('/_remove?n='+encodeURIComponent(n));draw(c)},50));
c.querySelectorAll('button').forEach(b=>b.__reactProps$fake={});
const add=()=>{c.dataset.q=q+1;fetch('/_add?n='+encodeURIComponent(n));draw(c)};
c.querySelector('[data-synthetics]').onclick=()=>window.needsAddress?askAddress(add):setTimeout(add,50)};
const askAddress=add=>{const m=document.createElement('div');m.id='modal';m.setAttribute('role','dialog');m.setAttribute('aria-modal','true');
m.style.cssText='position:fixed;inset:0;background:#fff';m.innerHTML='<h2>Check if we deliver to you</h2><input id="postcode"><button id="go">Continue</button>';document.body.append(m);
m.querySelector('#go').onclick=async()=>{await fetch('/_address');window.needsAddress=false;m.remove();if(window.addsAfterwards)add()}};
document.querySelectorAll('.c').forEach(draw)</script>`;

export async function startFakeOcado({ loggedIn = false, needsAddress = false, addsAfterwards = false } = {}) {
  const state = { loggedIn, needsAddress, searches: [], hits: {}, added: {} };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    state.hits[u.pathname] = (state.hits[u.pathname] || 0) + 1;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (u.pathname === '/login') return res.end('<!doctype html><title>Login</title><main><form action="/do-login"><input id="email"><button>Log in</button></form></main>');
    if (u.pathname === '/do-login') { state.loggedIn = true; res.writeHead(302, { Location: '/' }); return res.end(); }
    if (u.pathname === '/_address') { state.needsAddress = false; return res.end('ok'); }
    if (u.pathname === '/_add') { const n = u.searchParams.get('n'); state.added[n] = (state.added[n] || 0) + 1; return res.end('ok'); }
    if (u.pathname === '/_remove') { state.added[u.searchParams.get('n')]--; return res.end('ok'); }
    if (u.pathname === '/search') {
      state.searches.push(u.searchParams.get('q'));
      const q = u.searchParams.get('q').replace(/^Heinz /, ''); // a brand this shop doesn't sell
      const tiles = q === 'nothing' ? '' : tile('1', `Sponsored ${q}`, { featured: true }) + tile('2', `Gone ${q}`, { soldOut: true })
        + tile('3', `Plain ${q}`, { heading: true, inTrolley: (q === 'garlic' ? 1 : 0) + (state.added[`Plain ${q}`] || 0) }) + tile('4', `Other ${q}`, { inTrolley: state.added[`Other ${q}`] || 0 })
        + tile('5', `Organic ${q}`, { price: '£1.00', inTrolley: state.added[`Organic ${q}`] || 0 }) + tile('6', `M&amp;S ${q}`, { size: '1kg', price: '£5.00', inTrolley: state.added[`M&S ${q}`] || 0 })
        + tile('7', `Tiny ${q}`, { size: '100g', price: '£0.90' }) + (q === 'chicken' ? tile('9', 'M&amp;S small chicken', { size: '300g', price: '£1.60', inTrolley: state.added['M&S small chicken'] || 0 }) : '') + tile('8', `Frozen ${q}`, { heading: true, price: '£0.10' });
      return res.end(shell(state.loggedIn, `<script>needsAddress=${state.needsAddress};addsAfterwards=${addsAfterwards}</script>` + tiles + COUNTER));
    }
    if (u.pathname.startsWith('/products/')) return res.end(shell(state.loggedIn, '<h1>Pinned item</h1><div class="c" data-name="Pinned item" data-q="0"></div>' + tile('9', 'You may also like') + COUNTER));
    if (u.pathname === '/') return res.end(shell(state.loggedIn, 'Home'));
    res.statusCode = 404; res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}
