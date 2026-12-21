# Architecture

No build step. Plain HTML + CSS + ES modules, served as static files from GitHub Pages.
All data lives in `localStorage` on the one device. No accounts, no server.

```
index.html              app shell
css/app.css             "Cosy" theme (design C)
js/app.js               router, screens, rendering
js/store.js             localStorage state
js/ingredients.js       parse / normalise / scale / merge / price ingredients (pure, tested)
js/importer.js          recipe import from URL (schema.org JSON-LD) or pasted text
js/basket.js            build shopping list + encode basket for the Ocado helper
js/data/catalogue.js    ingredient catalogue: aisle, pack size, price, diet flags, cupboard default
js/data/recipes.js      starter recipe library (first batch, plus the list below)
js/data/recipes-more.js extra recipes, each with a source link
js/data/recipes-extra.js second batch of extra recipes (same format)
js/data/recipes-bbc.js  third batch, re-written from BBC Good Food dinner collections (source links)
js/data/recipes-bbc2.js fourth batch, same approach
js/data/recipes-bbc3.js fifth batch, same approach
js/data/recipes-bbc4.js sixth batch (pasta bakes, burgers, pies, pizzas)
sw.js                   offline cache (PWA)
ocado-helper/           Node + Playwright script Ed runs on his computer
tests/                  node:test unit tests (`npm test`)
```

## Recipe schema (`js/data/recipes.js`)

```js
export const RECIPES = [
  {
    id: 'chicken-tikka-traybake',      // kebab-case, unique
    title: 'Chicken tikka traybake',
    emoji: '🍗',
    colors: ['#d9742b', '#f2b84b'],    // gradient for the card (warm, readable white emoji)
    time: 35,                          // total minutes
    serves: 2,                         // servings the quantities below are written for
    kcal: 520,                         // per serving, approximate
    tags: ['chicken', 'traybake', 'quick'],   // free-form; used by filters
    description: 'One tray, minimal washing up.',
    ingredients: [
      { q: 500, u: 'g', n: 'chicken thigh fillets', prep: 'cut into chunks' },
      { q: 3, u: 'tbsp', n: 'tikka masala paste' },
      { q: 2, u: '', n: 'red onion', prep: 'cut into wedges' },
      { q: null, u: '', n: 'salt' },          // "to taste" -> q: null
    ],
    steps: ['Heat oven to 200C/180C fan...', '...'],
  },
];
```

Units (`u`): `g`, `kg`, `ml`, `l`, `tsp`, `tbsp`, `''` (count / each), `clove`, `tin`, `pinch`, `bunch`, `pack`.
`n` must be a key of the catalogue (exactly), so every ingredient can be priced and flagged.

## Catalogue schema (`js/data/catalogue.js`)

```js
export const CATALOGUE = {
  'chicken thigh fillets': {
    aisle: 'Meat & poultry',  // one of AISLES below
    base: 'g',                // 'g' | 'ml' | 'each'  (unit the pack size is measured in)
    pack: 500,                // pack size in base units
    price: 4.75,              // approx Ocado price for one pack, GBP
    search: 'chicken thigh fillets',  // Ocado search term
    flags: ['meat', 'poultry'],       // diet flags, see FLAGS
    cupboard: false,          // true = usually already at home (oil, salt, spices)
    aliases: ['chicken thighs', 'boneless chicken thighs'],
    each: 120,                // optional: grams (or ml) in one item, to convert counts <-> weight
  },
};
export const AISLES = ['Fruit & veg', 'Meat & poultry', 'Fish', 'Dairy & eggs', 'Bakery',
  'Pasta, rice & grains', 'Tins & jars', 'Sauces & condiments', 'Herbs & spices',
  'Baking', 'Frozen', 'World foods', 'Other'];
export const FLAGS = ['meat', 'poultry', 'pork', 'red-meat', 'fish', 'shellfish',
  'dairy', 'egg', 'gluten', 'nuts'];
```

Unit conversions: 1 tbsp = 15 ml/g, 1 tsp = 5 ml/g, 1 kg = 1000 g, 1 l = 1000 ml.
`clove`, `tin`, `bunch`, `pack` count as `each` for an item whose base is `each`.

## Basket format (app -> Ocado helper)

```json
{
  "version": 1,
  "app": "food-planner",
  "week": "2026-12-21",
  "created": "2026-12-20T23:00:00.000Z",
  "items": [
    { "name": "Chicken thigh fillets", "search": "chicken thigh fillets", "packs": 2, "amount": "1kg", "recipes": ["Chicken tikka traybake"] }
  ]
}
```

Transfer options:
1. **Basket code**: `FP1.` + base64url(deflate-raw(JSON)). Copy/share from the phone, paste into the helper.
2. **Download** `basket.json` and pass the path to the helper.
3. **Direct**: if the helper runs with `--serve` on the same computer, the app POSTs the JSON to
   `http://127.0.0.1:4747/basket` (helper checks the `Origin` header).
