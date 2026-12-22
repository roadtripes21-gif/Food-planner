// The summary you see when a basket is done. Pure, so it can be tested.
const pounds = n => `£${n.toFixed(2)}`;
const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Where your preferred brand cost more, biggest difference first. */
export function brandWarnings(result) {
  return result.added.map((a, key) => ({ ...a, key })).filter(a => a.cheaper).sort((a, b) => b.cheaper.saving - a.cheaper.saving).map(a => ({
    key: a.key, // its place in result.added, to ask for a swap
    saving: Math.round(a.cheaper.saving * 100) / 100,
    text: `${a.name}: ${a.product} is ${pounds(a.cheaper.paid)}. ${a.cheaper.title} (${a.cheaper.packs > 1 ? `${a.cheaper.packs} x ` : ''}${a.cheaper.size}) is ${pounds(a.cheaper.cost)}, so you paid ${pounds(a.cheaper.saving)} more`,
  }));
}

export const amountWarnings = result => result.added.filter(a => a.note).map(a => `${a.name}: ${a.note}`);

/** The summary in parts: { top, choices: [{ key, text }], rest }. The choices can be swapped. */
export function summaryParts(result) {
  const section = (title, rows = []) => (rows.length ? ['', title, ...rows.map(r => `• ${r}`)] : []);
  const dearer = brandWarnings(result);
  const top = result.swapped
    ? [`Swapped ${some(result.swapped.length, 'item')}.`, ...result.swapped.map(r => `• ${r}`), ...section('Not swapped:', result.notSwapped)]
    : [`Finished: ${some(result.added.length, 'item')} added to your trolley.`];
  if (dearer.length) top.push('', `Your preferred brand cost more for ${some(dearer.length, 'item')} (${pounds(dearer.reduce((s, d) => s + d.saving, 0))} in total):`);
  const rest = [...section('Worth checking:', amountWarnings(result)), ...section('Not found:', result.notFound), ...section('Could not add:', result.failed.map(f => f.name))];
  return { top: top.join('\n'), choices: dearer.map(({ key, text }) => ({ key, text })), rest: rest.join('\n').trim() };
}

/** The whole summary as lines of text. */
export function summaryLines(result) {
  const { top, choices, rest } = summaryParts(result);
  return [...top.split('\n'), ...choices.map(c => `• ${c.text}`), ...(rest ? ['', ...rest.split('\n')] : [])];
}
