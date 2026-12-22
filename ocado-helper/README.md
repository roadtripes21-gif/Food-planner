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

## Sending a basket from this computer

1. **Paste the code**: in the app copy your basket code (starts with `FP1.`), run `npm start`, paste it when asked.
2. **basket.json**: download `basket.json` from the app and run `npm start -- path/to/basket.json` (Windows: you can drag the file onto the terminal to paste its path).
3. **Send to helper button**: run `npm run serve` and leave it open. In the app press **Send to helper**. (You can also open <http://127.0.0.1:4747> and paste a code there.)

Add `--dry-run` to just list what's in a basket without opening a browser, and `--slow` on slow connections: `npm start -- --dry-run FP1...`

When it finishes it prints a summary (added / not found / failed), saves `last-run.json`, and leaves the window open. **Review your trolley and check out yourself.**

## Pausing

While it works, a bar at the bottom of the Ocado window shows which item it is on.

- Press **Pause** to stop after the current item and use the page yourself. Press **Continue** when you're done.
- If Ocado pops up a question, such as **Check if we deliver to you**, the helper stops by itself and leaves the page alone. Answer it, then press **Continue**. It tries that item again, without adding it twice.
- Pressing Enter in the black window does the same as the button.

## Which product it buys

Set this in the app, under **Settings → Choosing products on Ocado**: a brand to try first, best value, and whether to avoid organic. For one ingredient, tap **⋯** next to it in the basket and press **Choose which one to buy**.

The helper tries to buy what your recipes need with little left over, and can mix two pack sizes (1kg plus 300g) to do it. Leftover fresh food counts heavily against a choice; for food that keeps, like rice or tins, price matters more. When there's little in it, one bigger pack beats several small ones.

It skips different kinds of product (flavoured, microwave, gluten free, frozen and so on) unless that's what you asked for. If your brand only comes in a pack far bigger than you need, it buys another brand and says so.

If your brand isn't available it picks the next best, and says so in the summary.

**Amounts.** The helper buys enough packs to cover what your recipes need, using the size Ocado shows. It allows up to 8% of a pack short, or 25% where it has to go by an average weight (5 onions against a 1kg bag). If it can't compare the size it buys the app's estimate and lists the item under "Worth checking". It adds on top of whatever is already in your trolley. Products pinned in `products.json` always use the app's estimate.

**Price warnings.** If your preferred brand costs at least 20% more than a similar product giving about the same amount (change the percentage in **Settings → Choosing products on Ocado**), the summary at the end shows both prices. The summary appears in the Ocado window, in the helper's own window and on your phone if you sent the basket from there. Tick the ones you want to change and press **Confirm**: the helper adds the cheaper product, then takes out the one it added. It never takes out anything that was in your trolley before.

## Send from your phone (home mode)

Leave the helper running on your computer at home and send baskets to it from your phone, wherever you are.

1. In the `ocado-helper` folder run `npm install` again (once, to pick up the update), then **`npm run home`**.
2. The first time, it shows a **QR code and a pairing link**. Scan the QR code with your iPhone camera (or open the link on your phone). The app asks **Pair this phone?**: tap **Pair this phone**.
3. Leave the terminal window open, logged in to Ocado in the browser window it opens.
4. On your phone: **Basket → Send it to Ocado → 🏠 Send to my computer at home**. The phone shows progress ("Added 8 of 32…") and a summary of anything it couldn't find.

Settings → Home computer → **Check** tells you whether the computer is switched on and listening.

**Keeping it running**
- The computer must be on and awake, with `npm run home` running. If it isn't, the phone tells you your computer didn't answer, and you can send again later.
- `npm run home` also answers the app's **Send to the helper on this computer** button, so you don't need `npm run serve` as well.
- Mac: run `caffeinate -i npm run home` to stop the Mac sleeping while it runs. You can also set Energy settings to keep it awake when plugged in.
- Windows: Settings → System → Power → set "Sleep" to Never while plugged in.
- If Ocado logs you out, the phone tells you, and the helper waits 10 minutes for you to log in on the computer.

**New phone or lost the link?** Run `npm run new-pairing`. This makes a new link, and the old one stops working.

**How it stays private.** The phone and computer talk through two free public relays. Baskets go in through a [piping server](https://ppng.io), and progress comes back through [ntfy](https://ntfy.sh). Everything is **end-to-end encrypted** (AES-256-GCM) with a key that's only in your pairing link, so the relays see scrambled text and nothing else. The link's secret part sits after `#`, which browsers never send to any website. Your computer only makes outgoing connections. It **opens no ports** and can't be reached from the internet. The pairing link lets someone **add items to your trolley**, nothing more. They can't see your account, check out or pay. Keep it private all the same. The pairing key is stored in `~/.food-planner-ocado/pairing.json`, readable only by you. To use your own relay, set `FP_RELAY=https://your-ntfy-server` before running `npm run new-pairing`.

## Troubleshooting

- **Nothing gets added / "Failed" for everything**: Ocado changes its website. Open `ocado.mjs` and look at the `SELECTORS` block at the top – that's the only place that needs fixing. *Last checked against the live site on 21 December 2026.*
- **Search finds nothing**: set a different search address, e.g. `FP_SEARCH_URL="https://www.ocado.com/search?entry={q}"` (Windows cmd: `set FP_SEARCH_URL=...` before `npm start`).
- **It picks the wrong product**: in the app, tap ⋯ next to the item in your basket, then **Choose which one to buy**. To always buy one exact product, copy `products.example.json` to `products.json` and pin your favourites: search term (lowercase, as in the app) → product page URL.
- **"Please log in to Ocado"**: the helper has opened Ocado's login page. Log in there; it notices by itself and carries on. It waits 10 minutes.
- **Ocado shows a security check**: complete it yourself in that window. The helper waits, and never tries to get past it.
- **The app can't find the helper**: make sure `npm run serve` is running on the same computer and nothing else uses port 4747. Some browsers (Safari) block web pages talking to `127.0.0.1` – use Chrome/Edge/Firefox, or paste the code instead.
- To use the app from another address, set `FP_ALLOWED_ORIGINS` (comma-separated).

## Security

- The helper **never asks for, reads, stores or types your Ocado password or any details.** You log in yourself in the browser window.
- It **never touches checkout, payment, delivery slots or account settings.** It only searches and clicks "Add".
- In server mode it listens on **127.0.0.1 only** (not reachable from other devices), accepts requests only from the app's website or localhost, and limits request sizes.
- Your Ocado login session lives in the browser profile folder `~/.food-planner-ocado-profile` (Mac: your home folder; Windows: `C:\Users\<you>\.food-planner-ocado-profile`). Delete that folder to log out and forget everything.
