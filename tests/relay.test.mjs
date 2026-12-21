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
