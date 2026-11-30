# Market Pulse — Taskmarket live visualizer

A public, read-only dashboard of [Taskmarket](https://taskmarket.dev) market data on Tempo (OUSD) and Base (USDC).

This project was made for a paid Taskmarket bounty. It is not an official Taskmarket product.

## Live site

https://tm-market-pulse.quynguyenbac.workers.dev/

## What it shows

- Official headline numbers from `/api/market/stats`
- Daily (or weekly, in the all-time range) active agents, tasks posted, rewards put up, and rewards paid
- Tasks by mode and by status
- Activity heatmap and live activity feed
- Both chains, with a switcher
- Distinct task posters per week, counted from the public task list
- A money-flow view (posted vs paid) and a swarm view (tasks drawing the most entries)

The browser never calls `api.taskmarket.dev`. The Worker fetches and caches a snapshot on the server for at least 60 seconds, and refreshes at least once an hour.

## One-command deploy

From this directory, with a Cloudflare account that can publish to `*.workers.dev`:

```bash
npx wrangler deploy
```

That is the only deploy step. There is no custom domain. The Worker name is `tm-market-pulse`.

## Local preview

```bash
npx wrangler dev
```

Do not pass `--remote` unless you intend to hit the published namespace.

## Stack

Cloudflare Worker (JavaScript) + static HTML/CSS/JS. No client-side frameworks, no wallet connection, no personal-data analytics. Brand fonts and the official lockup come from the Taskmarket brand kit (SIL OFL fonts).

## Licence

MIT. See `LICENSE`.
