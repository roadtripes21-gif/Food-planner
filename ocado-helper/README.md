# Food Planner – Ocado helper

A small program that runs **on your own computer**. It opens a normal browser window, searches Ocado for each item in your weekly basket and adds it to your trolley. **You** then review the trolley and check out yourself.

## One-time setup

1. **Install Node.js** (LTS version) from <https://nodejs.org> – run the installer and accept the defaults (Mac and Windows).
2. **Get this project**: on GitHub press **Code → Download ZIP** and unzip it (or `git clone` it if you know how).
3. **Open a terminal in the `ocado-helper` folder**
   - Mac: open *Terminal*, type `cd ` (with a space), drag the `ocado-helper` folder onto the window, press Enter.
   - Windows: open the folder in Explorer, click the address bar, type `cmd`, press Enter.
4. Run `npm install` – this also downloads the browser the helper uses (a few minutes, once).
5. Run `npm start`. A browser window opens at Ocado. **Log in to Ocado yourself in that window.** Your login is remembered for next time.

## Sending a basket (three ways)

1. **Paste the code**: in the app copy your basket code (starts with `FP1.`), run `npm start`, paste it when asked.
2. **basket.json**: download `basket.json` from the app and run `npm start -- path/to/basket.json` (Windows: you can drag the file onto the terminal to paste its path).
3. **Send to helper button**: run `npm run serve` and leave it open. In the app press **Send to helper**. (You can also open <http://127.0.0.1:4747> and paste a code there.)

Add `--dry-run` to just list what's in a basket without opening a browser, and `--slow` on slow connections: `npm start -- --dry-run FP1...`

When it finishes it prints a summary (added / not found / failed), saves `last-run.json`, and leaves the window open. **Review your trolley and check out yourself.**

## Troubleshooting

- **Nothing gets added / "Failed" for everything**: Ocado changes its website. Open `basket.mjs` and look at the `SELECTORS` block at the top – that's the only place that needs fixing. *These selectors were written without access to the live site, so they may need a tweak the first time.*
- **Search finds nothing**: set a different search address, e.g. `FP_SEARCH_URL="https://www.ocado.com/search?entry={q}"` (Windows cmd: `set FP_SEARCH_URL=...` before `npm start`).
- **It picks the wrong product**: copy `products.example.json` to `products.json` and pin your favourites: search term (lowercase, as in the app) → product page URL.
- **"Not logged in" message**: log in in the browser window, then press Enter in the terminal.
- **The app can't find the helper**: make sure `npm run serve` is running on the same computer and nothing else uses port 4747. Some browsers (Safari) block web pages talking to `127.0.0.1` – use Chrome/Edge/Firefox, or paste the code instead.
- To use the app from another address, set `FP_ALLOWED_ORIGINS` (comma-separated).

## Security

- The helper **never asks for, reads, stores or types your Ocado password or any details.** You log in yourself in the browser window.
- It **never touches checkout, payment, delivery slots or account settings.** It only searches and clicks "Add".
- In server mode it listens on **127.0.0.1 only** (not reachable from other devices), accepts requests only from the app's website or localhost, and limits request sizes.
- Your Ocado login session lives in the browser profile folder `~/.food-planner-ocado-profile` (Mac: your home folder; Windows: `C:\Users\<you>\.food-planner-ocado-profile`). Delete that folder to log out and forget everything.
