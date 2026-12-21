import test from 'node:test';
import assert from 'node:assert/strict';
import { summaryLines } from '../ocado-helper/report.mjs';
import { doneMessage } from '../ocado-helper/home.mjs';
import { newPairingCode, parsePairingCode, seal } from '../js/relay.js';
import { createControl } from '../ocado-helper/control.mjs';
import { skip, quiet, withOcado } from './support/with-ocado.mjs';

const dear = (name, saving) => ({ name, product: `M&S ${name}`, packs: 1, wanted: 1, cheaper: { title: `Ocado ${name}`, size: '500g', packs: 2, cost: 2, paid: 2 + saving, saving } });
const result = { added: [dear('Peas', 0.5), dear('Chicken', 4.55), { name: 'Rice', product: 'Rice', packs: 1, wanted: 2, note: 'Ocado only allowed 1 of 2' }], notFound: ['Saffron'], failed: [] };

test('the summary lists dearer brand choices first, biggest difference first', () => {
  assert.deepEqual(summaryLines(result), [
    'Finished: 3 items added to your trolley.', '',
    'Your preferred brand cost more for 2 items (£5.05 in total):',
    '• Chicken: M&S Chicken is £6.55. Ocado Chicken (2 x 500g) is £2.00, so you paid £4.55 more',
    '• Peas: M&S Peas is £2.50. Ocado Peas (2 x 500g) is £2.00, so you paid £0.50 more', '',
    'Worth checking:', '• Rice: Ocado only allowed 1 of 2', '', 'Not found:', '• Saffron']);
});

test('a long summary is shortened to fit the message to the phone', async () => {
  const pairing = parsePairingCode(newPairingCode());
  const noise = () => Array.from({ length: 90 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join('');
  const many = { added: Array.from({ length: 60 }, (_, i) => ({ ...dear(noise(), i / 10 + 0.2), note: noise() })), notFound: [], failed: [] };
  const msg = await doneMessage(pairing, 60, many);
  assert.ok(msg.more > 0 && msg.dearer.length > 0 && msg.dearerCount === 60);
  await seal(pairing, { t: 'status', id: 'x', ref: 'y', ts: Date.now(), state: 'done', ...msg });
});

test('the summary stays in the Ocado window until you close it', { skip }, () => withOcado({ loggedIn: true }, async ({ shop, context, page }) => {
  const control = createControl({ log: quiet });
  await control.attach(context, shop.url);
  control.finish(summaryLines(result).join('\n'));
  await page.goto(shop.url + '/');
  await page.getByText('Your preferred brand cost more').waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.click('#food-planner-bar button');
  await page.locator('#food-planner-bar').waitFor({ state: 'detached' });
  assert.equal(control.state().summary, '');
}));
