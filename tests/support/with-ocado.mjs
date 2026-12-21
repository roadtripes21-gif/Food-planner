// Runs a test against the stand-in shop in a real (headless) browser.
import { createRequire } from 'node:module';
import { startFakeOcado } from './fake-ocado.mjs';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch {}
export const skip = chromium ? false : 'Playwright is not installed';
export const quiet = () => {};

export async function withOcado(opts, fn) {
  const shop = await startFakeOcado(opts);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await fn({ shop, context, page: await context.newPage(), opts: { baseUrl: shop.url + '/', log: quiet }, search: { searchUrl: shop.url + '/search?q={q}' } });
  } finally { await browser.close(); shop.close(); }
}
