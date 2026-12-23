# 📈 gal_folio

A private, personal stock portfolio tracker that runs on your own machine.
Live prices, gain/loss tracking, and your data stored in a plain file on disk.
No accounts, nothing public, no packages to install.

## Run it

From this folder:

```powershell
node server.js
```

Then open **http://localhost:5178** (on Windows it opens automatically).
To stop it, press `Ctrl+C` in the terminal.

> Tip: double-click **start.bat** to launch without opening a terminal yourself.

## Prices, including pre-market and after hours

Prices work out of the box — no signup, no API key. They come from CNBC's public
quote service, which reports the **pre-market** and **after-hours** print
alongside the regular session, so your portfolio keeps moving outside 9:30–16:00 ET.

The top bar shows which session you're looking at — *Pre-market*, *Market open*,
*After hours* or *Market closed* — and any row priced off an extended-hours trade
gets a small `Pre` / `Aft` line under the price showing how far it has moved since
the regular close.

### Optional: a free Finnhub key

A [Finnhub](https://finnhub.io) key is only needed for **ticker search and company
names** in the add-holding box and for **analyst ratings**, plus as a price fallback for anything the main
source doesn't recognise.

1. Sign up at **https://finnhub.io/register** (takes ~1 minute).
2. Copy your API key from the Finnhub dashboard.
3. In gal_folio, click **⚙ Settings**, paste the key, and Save.

The key is stored only in `data.json` on your machine and is sent straight to
Finnhub by your local server — it never goes anywhere else.

## Using it

- **Add a holding** — type a ticker (e.g. `AAPL`); pick from the search
  suggestions, enter your shares and average cost per share, then **Add**.
- **Stock page** — click any row for its price, your position, the analyst rating
  and every buy and sale. **Edit**, **Sell…** and **Buy more…** are at the bottom.
- **Edit / delete** — open a stock, then **Edit**. *Delete* is for fixing a row you
  shouldn't have added; it leaves no trace.
- **Sell** — open a stock, then **Sell…**. Enter the shares and the price you sold at (both
  prefilled with your whole position at the current price) and it shows the
  proceeds and realised gain before you commit. Selling reduces the position at
  its average cost, and closing it out removes the row but keeps the sale.
  Everything sold is listed under **Sold**, with the running realised total
  shown under *Total Gain / Loss*. Realised profit is also folded into the
  profit/loss chart, so taking money off the table doesn't look like a loss.
- **Analyst rating** — with a Finnhub key set, each stock that analysts cover shows
  a tag such as `Buy · 44` (44 analysts, Buy on average). Click it for the full split and how it
  compares with last month. Ratings are monthly, so they're fetched once a day.
- **Refresh** — prices auto-refresh every 60 seconds through pre-market, regular
  hours and after hours; once the market is fully closed it eases off to every 5
  minutes. Re-opening the app refreshes immediately, and ↻ forces it any time.

- **ESPP** — ⚙ Settings → **Set up ESPP…**. Enter the plan once (ticker,
  discount, lookback, monthly ₪ contribution, payday, offering start and
  purchase dates, holding period). The ESPP card at the bottom of the page then shows the money built up
  in the plan, the paydays so far, and a live estimate of what it buys at
  today's price and USD/ILS rate. Add the offering-start price (✎ on the card)
  so the lookback can use it. On purchase day, **Confirm purchase…** books the
  actual numbers from the plan statement as a lot. Leftover cash carries into
  the next period, which rolls forward on its own. ESPP lots appear as one
  `ESPP` row in Holdings; tap it to see each lot with its *sellable from* date,
  and tap a lot to sell from it. Money waiting in the plan counts toward Total
  value and Invested at face value. The estimated discount gain stays in the
  ESPP card until the shares are actually bought.
  If your contribution changes (a raise, a new %), edit the plan with ✎: enter
  the new monthly amount and the first payday it applies to. Earlier paydays
  keep the old amount. A payday on the offering start date counts toward the
  previous period; one on the purchase date counts toward that purchase.

The summary cards show your total value, today's move, total gain/loss, and how
much you've invested.

## Your data

Everything lives in **`data.json`** in this folder — your holdings, sales,
settings, and API key. Back it up by copying that one file. Deleting it resets the app.

## Use it on your phone / in the cloud

To reach the app from your iPhone (even when this PC is off), deploy it to a
host — see **[DEPLOY.md](DEPLOY.md)**. **Vercel + Upstash** is the recommended
combination: both are free, and Vercel never sleeps, so there's no wake‑up wait
when you open the app. Set a `GAL_PASSWORD` env var to turn on the login screen
(required before putting it on the internet); leave it unset for password‑free
local use.

## Notes

- Prices are returned in each stock's native currency (usually USD for US
  listings). The currency setting only changes the symbol used for formatting,
  it does not convert between currencies.
- Extended-hours prints exist for US-listed stocks and ETFs. Other listings still
  price fine, they just show the regular close outside their own trading hours.
- If a symbol shows `error`, neither price source recognised it — check the ticker.
