// Recipe filters ("More filters" menu): worked out from each recipe's ingredients, title and tags,
// so they also work for imported and home-made recipes. Pure, so it can be tested.
import { matchIngredient, recipeFlags } from './ingredients.js';
import { airFryer, appliancesFor } from './cooking.js';

export const FILTER_GROUPS = [
  { id: 'protein', label: 'Meat & protein', options: [
    ['chicken', '🍗 Chicken'], ['turkey', '🦃 Turkey'], ['beef', '🥩 Beef'], ['pork', '🥓 Pork'], ['lamb', '🐑 Lamb'],
    ['fish', '🐟 Fish'], ['seafood', '🦐 Seafood'], ['veggie', '🌱 Vegetarian'], ['vegan', '🌿 Vegan'],
  ] },
  { id: 'carb', label: 'Carbs', options: [
    ['pasta', '🍝 Pasta'], ['rice', '🍚 Rice'], ['noodles', '🍜 Noodles'], ['potato', '🥔 Potatoes'],
    ['sweetpotato', '🍠 Sweet potato'], ['bread', '🫓 Bread & wraps'], ['pastry', '🥧 Pastry & pies'],
    ['grains', '🌾 Couscous & grains'], ['lowcarb', '🥗 Low carb'],
  ] },
  { id: 'cuisine', label: 'Cuisine', options: [
    ['british', '🇬🇧 British'], ['italian', '🇮🇹 Italian'], ['indian', '🇮🇳 Indian'], ['mexican', '🇲🇽 Mexican'],
    ['chinese', '🥡 Chinese'], ['thai', '🇹🇭 Thai'], ['japanese', '🇯🇵 Japanese'], ['middleeastern', '🧆 Middle Eastern'],
    ['spanish', '🇪🇸 Spanish'], ['american', '🍔 American'],
  ] },
  { id: 'time', label: 'Time', options: [
    ['t20', '⚡ 20 min or less'], ['t30', '⏱ 30 min or less'], ['t45', '🕐 45 min or less'], ['slow', '🐢 Slow cook (over 1 hr)'],
  ] },
  { id: 'kitchen', label: 'Cook it with', options: [
    ['airfryer', '💨 Air fryer'], ['nooven', '🍳 No oven needed'],
  ] },
  { id: 'style', label: 'Style', options: [
    ['one-pot', '🍲 One-pot'], ['traybake', '🍳 Traybake'], ['fakeaway', '🥡 Fakeaway'], ['comfort', '🛋️ Comfort food'],
    ['healthy', '🥦 Healthy'], ['budget', '💷 Budget'], ['batch', '📦 Batch cook'], ['soup', '🥣 Soup'],
  ] },
];

const GROUP_OF = Object.fromEntries(FILTER_GROUPS.flatMap(g => g.options.map(([id]) => [id, g.id])));
export const filterLabel = id => FILTER_GROUPS.flatMap(g => g.options).find(o => o[0] === id)?.[1] || id;

const RX = {
  chicken: /\bchicken\b(?! stock)/,
  turkey: /\bturkey\b/,
  beef: /\b(beef|steak|brisket|sirloin|ribeye|rump|braising)\b(?! stock)/,
  pork: /\b(pork|bacon|ham|chorizo|pancetta|sausages?|lardons|gammon|salami|prosciutto|nduja)\b/,
  lamb: /\blamb\b(?! stock)/,
  fish: /\b(salmon|cod|haddock|tuna|mackerel|sardines?|anchov\w*|trout|sea ?bass|pollock|hake|plaice|basa|white fish|fish fillets?|smoked fish|kipper)\b/,
  seafood: /\b(prawns?|shrimps?|mussels?|squid|calamari|crab|scallops?|clams?|lobster|seafood)\b/,
  pasta: /\b(pasta|spaghetti|penne|linguine|tagliatelle|fusilli|lasagne|lasagna|macaroni|rigatoni|orzo|conchiglie|farfalle|pappardelle|gnocchi|tortellini|ravioli|orecchiette|bucatini|ziti)\b/,
  rice: /\b(rice|risotto|arborio|basmati|jasmine|paella)\b(?! (noodles?|vinegar|wine|paper))/,
  noodles: /\b(noodles?|udon|ramen|soba|vermicelli|pad thai|chow mein)\b/,
  potato: /\b(potato(es)?|chips|wedges|mash|hash browns?|charlotte|maris piper)\b/,
  sweetpotato: /\bsweet potato(es)?\b/,
  bread: /\b(bread|wraps?|tortillas?|pitta|pita|naan|buns?|baguette|ciabatta|flatbreads?|sourdough|brioche|rolls?|toast|pizza|focaccia|taco shells?|bagels?|muffins?|crumpets?)\b/,
  pastry: /\b(pastry|puff|filo|shortcrust|pie)\b/,
  grains: /\b(couscous|bulgur|quinoa|barley|farro|freekeh|polenta|grains?|lentils?)\b/,
};

const CUISINE_RX = {
  british: /\b(shepherd'?s|cottage pie|toad in the hole|bangers|sunday roast|roast (chicken|beef|lamb|pork)|fish (and|&) chips|fish finger|pie|crumble|hotpot|beef stew|yorkshire|ploughman|welsh|scotch|bubble and squeak|gammon|pasty|british)\b/,
  italian: /\b(pasta|spaghetti|penne|lasagne|risotto|pesto|gnocchi|pizza|carbonara|bolognese|parmigiana|focaccia|arrabbiata|puttanesca|cacciatore|saltimbocca|orzo|tagliatelle|linguine|ragu|ragù|piccata|minestrone|caprese|cannellini|italian)\b/,
  indian: /\b(curry|tikka|korma|madras|masala|dal|dhal|daal|bhaji|biryani|balti|jalfrezi|vindaloo|rogan josh|saag|paneer|naan|garam|tandoori|dopiaza|pakora|samosa|keema|indian)\b/,
  mexican: /\b(taco|tacos|fajitas?|burritos?|enchiladas?|quesadillas?|nachos|chipotle|salsa|guacamole|chilli con carne|chili|mexican|tortilla|jalape|refried|mole|carnitas|tex-mex)\b/,
  chinese: /\b(hoisin|five[- ]spice|sweet (and|&) sour|chow mein|kung pao|szechuan|sichuan|char siu|stir[- ]fry|stir[- ]fried|black bean sauce|oyster sauce|egg fried rice|chinese|dumplings?|bok choy|pak choi|crispy chilli beef|salt (and|&) pepper)\b/,
  thai: /\b(thai|pad thai|lemongrass|green curry|red curry|massaman|panang|fish sauce|galangal|kaffir|satay)\b/,
  japanese: /\b(katsu|teriyaki|miso|udon|ramen|sushi|japanese|yakitori|tonkatsu|edamame|mirin|gyoza|donburi|yaki)\b/,
  middleeastern: /\b(harissa|za'?atar|sumac|tahini|falafel|shawarma|kofta|koftas|hummus|houmous|tagine|shakshuka|freekeh|pomegranate molasses|middle eastern|moroccan|lebanese|persian|turkish|pitta|halloumi|baharat|ras el hanout)\b/,
  spanish: /\b(paella|patatas bravas|spanish|tapas|manchego|gazpacho|chorizo (and|&)|catalan|romesco)\b/,
  american: /\b(burgers?|bbq|barbecue|pulled pork|mac (and|&) cheese|hot dogs?|buffalo|cajun|sloppy joe|meatloaf|cornbread|american|philly|ranch|smash)\b/,
};

const cache = new WeakMap();

// All filter ids that apply to a recipe.
export function recipeFacets(recipe, catalogue) {
  if (cache.has(recipe)) return cache.get(recipe);
  const out = new Set();
  const flags = recipeFlags(recipe, catalogue);
  const names = recipe.ingredients.map(i => (i.key || matchIngredient(i.n, catalogue) || i.n || '').toLowerCase());
  const ingText = ' ' + names.join(' | ') + ' ';
  const tags = new Set((recipe.tags || []).map(t => String(t).toLowerCase()));
  const title = String(recipe.title || '').toLowerCase();
  const all = `${title} | ${[...tags].join(' ')} | ${ingText}`;

  for (const k of ['chicken', 'turkey', 'beef', 'pork', 'lamb', 'fish', 'seafood']) {
    if (RX[k].test(ingText) || tags.has(k)) out.add(k);
  }
  if (flags.has('pork')) out.add('pork');
  const meatOrFish = ['meat', 'fish', 'shellfish'].some(f => flags.has(f)) ||
    ['chicken', 'turkey', 'beef', 'pork', 'lamb', 'fish', 'seafood'].some(k => out.has(k));
  if (!meatOrFish || tags.has('vegetarian') || tags.has('vegan')) {
    // tags win only if ingredients agree there's no meat or fish
    if (!['chicken', 'turkey', 'beef', 'pork', 'lamb', 'fish', 'seafood'].some(k => out.has(k))) out.add('veggie');
  }
  if (out.has('veggie') && (tags.has('vegan') || !['dairy', 'egg'].some(f => flags.has(f)) && !/\bhoney\b/.test(ingText))) out.add('vegan');

  // carbs: sweet potato is its own thing, so don't count it as potato
  const carbText = `${title} | ${ingText}`;
  const noSweet = carbText.replace(/sweet potato(es)?/g, '');
  for (const k of ['pasta', 'rice', 'noodles', 'potato', 'bread', 'pastry', 'grains']) if (RX[k].test(noSweet)) out.add(k);
  if (RX.sweetpotato.test(carbText)) out.add('sweetpotato');
  if (/\bpie\b/.test(title) || tags.has('pie')) out.add('pastry');
  if (!['pasta', 'rice', 'noodles', 'potato', 'sweetpotato', 'bread', 'pastry', 'grains'].some(k => out.has(k)) && !/\b(flour|breadcrumbs?)\b/.test(ingText)) out.add('lowcarb');

  for (const [k, rx] of Object.entries(CUISINE_RX)) if (tags.has(k) || tags.has(k.replace('middleeastern', 'middle-eastern')) || rx.test(all)) out.add(k);
  if (tags.has('curry') && !out.has('thai') && !out.has('japanese')) out.add('indian');
  if (tags.has('asian') && !['chinese', 'thai', 'japanese', 'indian'].some(k => out.has(k))) out.add('chinese');

  const t = Number(recipe.time) || 0;
  if (t && t <= 20) out.add('t20');
  if (t && t <= 30) out.add('t30');
  if (t && t <= 45) out.add('t45');
  if (t > 60 || tags.has('slow')) out.add('slow');

  for (const k of ['one-pot', 'traybake', 'fakeaway', 'comfort', 'healthy', 'budget', 'batch', 'soup']) if (tags.has(k)) out.add(k);
  if (/\bsoup\b/.test(title)) out.add('soup');
  if (/\btray ?bake\b/.test(title)) out.add('traybake');
  if (/\bone[- ]pot\b/.test(title)) out.add('one-pot');

  if (airFryer(recipe)?.fit === 'good') out.add('airfryer');
  if (!appliancesFor(recipe).has('oven')) out.add('nooven');

  cache.set(recipe, out);
  return out;
}

// Selected filters: OR within a group, AND across groups.
export function matchesFilters(recipe, selected, catalogue) {
  if (!selected || !selected.size) return true;
  const facets = recipeFacets(recipe, catalogue);
  const byGroup = {};
  for (const id of selected) (byGroup[GROUP_OF[id]] ||= []).push(id);
  return Object.values(byGroup).every(ids => ids.some(id => facets.has(id)));
}

// How many recipes each option would show, given the other selections (for the counts in the menu).
export function optionCounts(recipes, selected, catalogue) {
  const counts = {};
  for (const g of FILTER_GROUPS) {
    const others = new Set([...selected].filter(id => GROUP_OF[id] !== g.id));
    const base = recipes.filter(r => matchesFilters(r, others, catalogue));
    for (const [id] of g.options) counts[id] = base.reduce((n, r) => n + (recipeFacets(r, catalogue).has(id) ? 1 : 0), 0);
  }
  return counts;
}
