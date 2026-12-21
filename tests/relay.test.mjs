import test from 'node:test';
import assert from 'node:assert/strict';
import { newPairingCode, parsePairingCode, seal, open, poll, publish } from '../js/relay.js';

test('pairing codes round-trip and reject junk', () => {
  const p = parsePairingCode(newPairingCode());
  assert.match(p.topic, /^fp-[A-Za-z0-9_-]{22}$/);
  assert.equal(p.keyBytes.length, 32);
  assert.equal(p.relay, 'https://ntfy.sh');
  assert.equal(parsePairingCode(newPairingCode('https://relay.example.com')).relay, 'https://relay.example.com');
  assert.throws(() => parsePairingCode('hello'));
  assert.throws(() => parsePairingCode('FPP1.abc'));
  assert.throws(() => parsePairingCode(newPairingCode() .split('@')[0] + '@http://evil.example.com'));
});

test('seal/open round-trip; wrong key or tampering fails', async () => {
  const a = parsePairingCode(newPairingCode());
  const b = parsePairingCode(newPairingCode());
  const msg = await seal(a, { t: 'basket', id: 'x', ts: 1, basket: { version: 1, items: [] } });
  assert.deepEqual((await open(a, msg)).t, 'basket');
  assert.equal(await open(b, msg), null);
  const tampered = msg.slice(0, -3) + (msg.endsWith('A') ? 'B' : 'A') + msg.slice(-2);
  assert.equal(await open(a, tampered), null);
  assert.equal(await open(a, 'plain text'), null);
});

test('a realistic 40-item basket fits in one relay message', async () => {
  const p = parsePairingCode(newPairingCode());
  const items = Array.from({ length: 40 }, (_, i) => ({ name: 'Chicken thigh fillets ' + i, search: 'chicken thigh fillets ' + i, packs: 2, amount: '1.2kg', recipes: ['Chicken tikka traybake', 'Chicken fajitas'] }));
  const msg = await seal(p, { t: 'basket', id: 'x', ts: Date.now(), basket: { version: 1, items } });
  assert.ok(msg.length < 4000, `length ${msg.length}`);
});

test('publish + poll through a fake ntfy relay', async () => {
  const store = [];
  const fake = async (url, opts = {}) => {
    if (opts.method === 'POST') { store.push({ id: 'm' + store.length, time: 1, event: 'message', message: opts.body }); return new Response('{}'); }
    return new Response(store.map(m => JSON.stringify(m)).join('\n') + '\n');
  };
  const p = parsePairingCode(newPairingCode());
  await publish(p, { t: 'ping', id: 'a', ts: 1 }, fake);
  store.push({ id: 'junk', event: 'message', message: 'someone else' });
  const got = await poll(p, 'all', fake);
  assert.equal(got.length, 1);
  assert.equal(got[0].t, 'ping');
  assert.equal(got[0]._msgId, 'm0');
});

test('subscribe reads a streamed response line by line', async () => {
  const p = parsePairingCode(newPairingCode());
  const { seal } = await import('../js/relay.js');
  const m1 = await seal(p, { t: 'status', id: '1', ref: 'x', state: 'received' });
  const m2 = await seal(p, { t: 'status', id: '2', ref: 'x', state: 'done' });
  const lines = [JSON.stringify({ event: 'open' }), JSON.stringify({ id: 'a', event: 'message', message: m1 }), JSON.stringify({ event: 'keepalive' }), JSON.stringify({ id: 'b', event: 'message', message: m2 })].join('\n') + '\n';
  const enc = new TextEncoder().encode(lines);
  const body = new ReadableStream({ start(c) { c.enqueue(enc.slice(0, 50)); c.enqueue(enc.slice(50)); c.close(); } });
  const got = [];
  const { subscribe } = await import('../js/relay.js');
  await subscribe(p, 'all', m => got.push(m.state), { fetchImpl: async () => new Response(body) });
  assert.deepEqual(got, ['received', 'done']);
});

test('inbox: phone message reaches a waiting helper; offline times out', async () => {
  const { sendToInbox, receiveInbox, inboxUrl } = await import('../js/relay.js');
  const p = parsePairingCode(newPairingCode());
  assert.equal(inboxUrl(p), `https://ppng.io/${p.topic}-in`);
  let waiting = null;
  const fake = async (url, opts = {}) => {
    if (opts.method === 'POST') {
      if (!waiting) return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      waiting(opts.body); waiting = null; return new Response('[INFO] done');
    }
    return new Promise(res => { waiting = body => res(new Response(body)); });
  };
  const got = receiveInbox(p, { fetchImpl: fake });
  await sendToInbox(p, { t: 'basket', id: 'z', ts: 1, basket: { version: 1, items: [] } }, { fetchImpl: fake });
  assert.equal((await got).id, 'z');
  await assert.rejects(sendToInbox(p, { t: 'ping', id: 'y', ts: 1 }, { fetchImpl: fake, timeoutMs: 200 }), e => e.code === 'offline');
});
