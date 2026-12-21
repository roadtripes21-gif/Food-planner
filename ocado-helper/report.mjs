// The summary you see when a basket is done. Pure, so it can be tested.
const pounds = n => `£${n.toFixed(2)}`;
const some = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** Where your preferred brand cost more, biggest difference first. */
export function brandWarnings(result) {
  return result.added.filter(a => a.cheaper).sort((a, b) => b.cheaper.saving - a.cheaper.saving).map(a => ({
    saving: Math.round(a.cheaper.saving * 100) / 100,
    text: `${a.name}: ${a.product} is ${pounds(a.cheaper.paid)}. ${a.cheaper.title} (${a.cheaper.packs > 1 ? `${a.cheaper.packs} x ` : ''}${a.cheaper.size}) is ${pounds(a.cheaper.cost)}, so you paid ${pounds(a.cheaper.saving)} more`,
  }));
}

export const amountWarnings = result => result.added.filter(a => a.note).map(a => `${a.name}: ${a.note}`);

/** The whole summary as lines of text. */
export function summaryLines(result) {
  const lines = [`Finished: ${some(result.added.length, 'item')} added to your trolley.`];
  const section = (title, rows) => { if (rows.length) lines.push('', title, ...rows.map(r => `• ${r}`)); };
  const dearer = brandWarnings(result);
  section(`Your preferred brand cost more for ${some(dearer.length, 'item')} (${pounds(dearer.reduce((s, d) => s + d.saving, 0))} in total):`, dearer.map(d => d.text));
  section('Worth checking:', amountWarnings(result));
  section('Not found:', result.notFound);
  section('Could not add:', result.failed.map(f => f.name));
  return lines;
}
