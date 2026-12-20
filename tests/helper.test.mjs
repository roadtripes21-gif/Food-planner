import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { decodeBasketCode, validateBasket, parseBasketInput, isOriginAllowed, isHostAllowed } from '../ocado-helper/lib.mjs';

const basket = { version: 1, app: 'food-planner', week: '2026-12-21', items: [{ name: 'Chicken', search: 'chicken thigh fillets', packs: 2 }] };
const code = 'FP1.' + zlib.deflateRawSync(Buffer.from(JSON.stringify(basket))).toString('base64url');

test('decodes a basket code', () => {
  assert.deepEqual(decodeBasketCode(code).items[0].packs, 2);
  assert.equal(parseBasketInput(code).items.length, 1);
  assert.equal(parseBasketInput(' ' + code.slice(0, 10) + '\n' + code.slice(10) + ' ').items.length, 1);
});
test('rejects bad codes', () => {
  assert.throws(() => decodeBasketCode('hello'));
  assert.throws(() => decodeBasketCode('FP1.!!!notvalid'));
});
test('validation rejects bad input', () => {
  const ok = { name: 'a', search: 'a', packs: 1 };
  assert.doesNotThrow(() => validateBasket({ version: 1, items: [ok] }));
  assert.throws(() => validateBasket(null));
  assert.throws(() => validateBasket({ version: 2, items: [ok] }));
  assert.throws(() => validateBasket({ version: 1, items: 'x' }));
  assert.throws(() => validateBasket({ version: 1, items: Array(201).fill(ok) }));
  assert.throws(() => validateBasket({ version: 1, items: [{ ...ok, packs: 0 }] }));
  assert.throws(() => validateBasket({ version: 1, items: [{ ...ok, packs: 21 }] }));
  assert.throws(() => validateBasket({ version: 1, items: [{ ...ok, packs: 1.5 }] }));
  assert.throws(() => validateBasket({ version: 1, items: [{ ...ok, name: 'x'.repeat(201) }] }));
  assert.throws(() => validateBasket({ version: 1, items: [{ ...ok, search: '' }] }));
});
test('origin allow/deny', () => {
  assert.ok(isOriginAllowed('https://roadtripes21-gif.github.io'));
  assert.ok(isOriginAllowed('http://localhost:8080'));
  assert.ok(isOriginAllowed('http://127.0.0.1:5500'));
  assert.ok(isOriginAllowed('https://example.org', ['https://example.org']));
  assert.ok(!isOriginAllowed('https://evil.example'));
  assert.ok(!isOriginAllowed('https://roadtripes21-gif.github.io.evil.com'));
  assert.ok(!isOriginAllowed('http://localhost.evil.com'));
  assert.ok(!isOriginAllowed(''));
  assert.ok(isHostAllowed('127.0.0.1:4747'));
  assert.ok(!isHostAllowed('evil.com'));
});
