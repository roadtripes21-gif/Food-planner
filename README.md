# Food planner 🍽️

A free, Mob-style weekly dinner planner. Plan the week, get one merged shopping list,
and send it to your Ocado trolley with a small helper on your computer.

**Open the app:** https://roadtripes21-gif.github.io/Food-planner/

## What it does

- **Week planner**: seven dinners in a cosy two-column grid. Tap a day to pick a recipe, or
  **✨ Fill the week** to get a varied week (quick dinners on weekdays, no repeats, favourites first).
- **Recipes**: 107 starter recipes, your own recipes, and **import from a web link**
  (BBC Good Food, Mob, Jamie Oliver and most recipe sites) or pasted text.
- **Portions**: default 2 people, change it per night or per recipe; every quantity scales.
- **Diet filters**: no fish by default; also shellfish, pork, red meat, meat, dairy, egg, gluten, nuts.
- **Shopping basket**: merges duplicate ingredients across the week, sorts by aisle,
  skips your **store cupboard**, lets you mark "already have it", add extras like milk,
  and estimates the cost in whole Ocado packs, with an optional weekly budget.
- **Send it to Ocado**: copy a basket code, download `basket.json`, or send straight to the helper.
- Works offline and installs to your home screen. Everything stays on your device.

## Add it to your iPhone home screen

Open the link in Safari, tap **Share**, then **Add to Home Screen**.

## The Ocado helper

Ocado has no public API, so a small program on your computer opens a normal browser window,
you log in to Ocado yourself once, and it searches for and adds each item. It never sees your password and never checks out.
Setup: [ocado-helper/README.md](ocado-helper/README.md).

## For developers

Plain HTML, CSS and JavaScript modules; no build step. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```sh
npm test            # unit tests (node:test)
npm run serve       # http://localhost:8080
```
