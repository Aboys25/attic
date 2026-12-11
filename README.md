# Attic — what your old Solana wallet is actually worth

**[Live demo](https://aboys25.github.io/attic/) · [Demo video (under 3 minutes)](https://www.youtube.com/watch?v=yuLT8HelzJ8) · Paste a public address, or open a snapshot preset — no wallet connection, ever.**

Your wallet app shows $0 next to a token. Sometimes that $0 is a lie: the
token still sits in a live pool with real money against it, and the pricing
feed simply has no price for it. Sometimes the opposite is true — a fat
spot value belongs to a token nobody has traded, held by ten wallets, and
counting it as money would be the bigger lie.

**Attic sorts the forgotten tokens in any public Solana wallet into
Treasure, Dust, Trap, or Ghost, then totals only what deserves counting —
in dollars and rupiah, read-only, with no wallet connection.**

Paste a public address. That is all Attic ever asks for. No connection, no
signing, no transactions, no account, and no API key of yours.

![Attic home screen: a warm attic hero, one address input, and snapshot presets](assets/attic-home.png)

## The example that built it

Attic opens on a labelled snapshot of a donation address a charity in
Indonesia publishes itself, read read-only at **2026-12-11T10:30:13Z**
(`data/charity-snapshot.json`; balances move, this is one labelled moment).
40 token accounts, 16 nonzero mints, 24 empty accounts. The wallet screen
tells one story; the pools tell a more careful one:

| | At that moment |
|---|---|
| Careful total (SOL + Treasure + Dust estimates only) | **$2,739.61 ≈ Rp50.399.161** |
| Native SOL | 4.1326744 SOL = $236.93 |
| Visible Treasure | $2,155.81 in canonical USDC |
| Hidden behind $0 pricing, and counted carefully | **$346.35 estimate** ($351.89 at spot) |
| Trap spot value, excluded on purpose | $544.98 across 6 tokens |
| Rent sitting in empty accounts (information only) | 0.04901232 SOL ≈ $2.81, 24 accounts |
| Verdicts | 3 Treasure · 6 Dust · 6 Trap · 1 Ghost |

The hidden money is two tokens the usual token pricing returns nothing
for. One is TWTR: 930,713.85 tokens, priced at $0 by token-level pricing,
still quoted in a Meteora pool holding $41,102 — $339.89 at spot, about
$334.36 if sold into that pool alone. Attic labels it Treasure with
**low confidence and loud warnings**, because nobody traded it in the
previous 24 hours. The other is 15 RNGR, $12.00 at spot, against a
$526,950 pool that was also quiet that day.

The excluded $544.98 matters just as much. The largest piece is a token
called JARVIS: 51 million tokens, $231.78 at pool spot, 10 holders in
total, the ten biggest wallets holding 99.9946% of supply, zero trades in
24 hours, and a GeckoTerminal trust score of 0. Attic does not call that a
scam — concentration figures include pool and bonding-curve wallets, so no
single number convicts a token here. It says *do not count this yet*, shows
the facts, and keeps it out of the total.

None of this claims the charity — or anyone — can certainly recover any
amount. Spot values are arithmetic, pools go stale, and a quiet pool can be
a room nobody visits. What Attic offers is a careful, explained second
opinion on a wallet screen that currently says $0 and moves on.

![The charity snapshot: careful total, hidden money, excluded traps, and verdict shelves](assets/attic-charity.png)

## What it does

1. **Reads the wallet, read-only.** Native balance plus every SPL and
   Token-2022 token account, aggregated by mint with `BigInt` raw amounts,
   empty accounts and their rent counted separately.
2. **Prices what the feed prices.** GeckoTerminal token data gives names,
   prices, reserves, and each token's top pools.
3. **Goes looking for the $0s.** For tokens with no token-level price,
   Attic asks for the token's pools directly and reads the price from the
   correct side of the pool. Finds are marked **hidden**.
4. **Checks the material tokens.** Holder counts, top-10 concentration,
   mint/freeze authorities, honeypot and NSFW flags, trust score.
5. **Labels everything, with reasons.** Every card explains its verdict in
   plain English and lists what could still bite. Abusive or
   trick-character token names are hidden, never printed; a famous name
   (USDC, USDT, SOL) on the wrong mint is a Trap on sight, because on
   Solana the mint is the identity and the name is just text.
6. **Totals carefully.** Native SOL plus Treasure and Dust pool estimates.
   Trap spot value is shown as money *excluded*; Ghosts contribute no
   number; empty-account rent is information only. USD and IDR side by
   side, a copyable summary, and a downloadable share card.

Two presets work with no address handy: the charity snapshot above (with a
"refresh live" button), and **Solana's attic** — the incinerator address
users send unwanted tokens to. The incinerator view applies the same
verdict rules at chain scale and prints its own coverage: how many mints
exist, how many were checked, how many were classified, and by what method,
so a partial sweep is never dressed up as a complete one. In the shipped
snapshot (balances 2026-12-11T11:24Z, market data until 12:16:49Z), all
38,447 nonzero mints across 38,762 accounts were checked: 561 Treasure,
2,643 Dust, 352 Trap and 34,891 Ghost. Treasure that actually traded in
24 hours estimates to $3,762,378.46, dominated by a few meme pools; 1,271.15
canonical wSOL ($72,885.21) was really burned. Spot totals are deliberately
not published at this scale — one Ghost alone has $2.08 billion of spot
arithmetic over a $0.53 pool — and a fake USDT spelled with Armenian,
Cyrillic and Cherokee look-alike letters is caught as a Trap. None of the
value is reachable, which is exactly why it is the honest scale test for
the $0 problem.

![Solana's attic: incinerator scale, coverage and careful estimates](assets/attic-incinerator.png)

![Attic on a phone-sized screen](assets/attic-mobile.png)

## The verdicts

Thresholds live in one place in `src/core.js` (`THRESHOLDS`), so this page
and the code cannot quietly drift apart.

- **Treasure** — at least $1 at spot, at least $1,000 in its deepest pool,
  and either real trading in the last 24 hours or a pool of $10,000+ that
  matters even on a quiet day. A quiet Treasure is low-confidence, loudly.
  Canonical USDC/USDT/SOL at $1+ are Treasure at full spot value: their
  real markets are far deeper than any single pool a feed lists first, and
  walking them through a pool formula would invent slippage.
- **Dust** — real and priced, but crumbs, a shallow pool, or a modest pool
  nobody has touched lately. Counted at its pool estimate, never at the
  flattering spot number.
- **Trap** — a famous name on the wrong mint, a honeypot flag, or a
  *combination*: extreme concentration plus silence plus almost no
  holders, or a rock-bottom trust score plus concentration or quiet. A
  combination Trap means "do not count this yet", not an accusation.
- **Unchecked** — live reads only: at least $1 at spot in a real market,
  but the holder/authority check never answered (even after a retry), the
  read's check cap was spent on bigger balances, or enrichment stopped
  before it was reached. Held out of every total until a check lands.
  This state exists because of a measured failure, not tidiness: in the
  first clean-browser live test (11 Dec 2026) four keyless holder checks
  failed, every combination Trap in that wallet depended on exactly that
  check, and concentrated silence quietly became Dust in the total. A
  missing answer is not evidence of safety.
- **Ghost** — no usable price, or a price over less than $100 of total market reserve. Dead, brand new, or an NFT; either way there is no honest
  number, so Attic prints none.

### The careful estimate

Spot value assumes you can sell everything at the last price. You cannot.
If a holding is worth *G* at spot and the deepest pool holds *R* in total,
the money side is about *R/2*, and a constant-product (CPMM) sale returns
roughly:

```
estimate = (R/2 · G) / (R/2 + G)
```

Assumptions, stated in the app too: the top pool behaves like a
constant-product market with roughly half its reserve on the money side;
the estimate is **before fees, top pool only, no routing, no other pools,
not a quote**. Concentrated-liquidity and bonding-curve pools do not
behave exactly like this, reserves can be stale or one-sided in practice,
and nothing here promises anyone will still be in that pool tomorrow. It is
deliberately smaller than spot — a careful estimate, not an execution
price.

### The pool-side rule (the expensive mistake)

TWTR is the **quote** side of its pool (`SLERF / TWTR`). Read
`base_token_price_usd` blindly and a few hundred dollars becomes a fantasy
fortune. Attic decides the side only from the JSON:API relationship IDs
(`solana_<mint>` for `base_token` / `quote_token`), uses that side's price,
and prices nothing if the mint is on neither side. The pool's display name
is never trusted — anyone can write a name. This is covered by tests,
including a quote-side fixture shaped like the real TWTR pool.

## Run it from a clean clone

Zero dependencies, no build step, no keys, no `.env` needed:

```bash
git clone <this repo>
cd attic
npm test          # 38 Node tests, pure core + live-path order, held-out checks and asset versioning, no network
npm run serve     # python3 -m http.server 8765
# open http://localhost:8765
```

Any static file server works just as well; the app is plain HTML, CSS, and
ES modules. One honest difference from the hosted demo: the project's RPC
relay answers only the demo's origin, so a clone gets the snapshot presets,
the public fallbacks if they feel like answering, and your own RPC URL under
Advanced — which is the reliable live path locally. (Opening `index.html` as a `file://` URL will not load ES
modules or snapshot JSON in most browsers — use the server.) Tests need
only a modern Node with the built-in test runner.

## How the CoinGecko API is used

CoinGecko's data is the market half of the product — Solana RPC can say what
a wallet holds, but only CoinGecko/GeckoTerminal can say whether a market
still exists for it. No key exists anywhere in this repo or the browser. On
the hosted demo, market reads ask the Attic relay first: four exact CoinGecko
Pro shapes (simple price; Solana token multi, pools and info), rebuilt
server-side from validated mints, origin-pinned, rate-limited and cached
30–60 seconds, using this hackathon project's own Analyst key only if it is
configured in a Worker secret. That complimentary access ends **31 Dec
2026**; a 503/401/403/429 or network refusal disables the market relay for
the rest of that read and the keyless endpoints below take over, paced. A
local clone gets that same keyless path because the relay answers only the
demo origin.

The same reads, keyless on GeckoTerminal (`https://api.geckoterminal.com/api/v2`) or keyed through the relay on CoinGecko Pro (`/api/v3/onchain/...`):

- `GET /networks/solana/tokens/multi/{mints}?include=top_pools` — batches
  of 50 mints: names, symbols, CoinGecko coin IDs, token-level price (what
  most wallets show), total reserve, 24h volume, and top pools.
- `GET /networks/solana/tokens/{mint}/pools?include=base_token,quote_token,dex&page=1`
  — the hidden-money step, only for tokens whose token-level price is null,
  prioritised by known reserve, capped at 16 per live read. The
  highest-reserve pool that actually contains the mint wins, priced by
  mint side as above.
- `GET /networks/solana/tokens/{mint}/info` — holder count, top-10
  distribution, mint/freeze authorities, honeypot/NSFW flags, GT trust
  score, only for material candidates (spot ≥ $1, non-canonical), capped
  at 12 per live read.

CoinGecko (`https://api.coingecko.com/api/v3`, keyless):

- `GET /simple/price?ids=usd-coin,solana&vs_currencies=usd,idr&include_last_updated_at=true`
  — the SOL price and the rupiah rate in one answer. IDR per USD is derived
  as USDC-in-rupiah ÷ USDC-in-dollars, so both currencies describe the same
  moment. If this call fails, dollars still work and rupiah is marked
  unavailable rather than guessed.

Manners toward a free API, corrected on evidence: CoinGecko's current
keyless documentation puts CoinGecko and GeckoTerminal at roughly **5 calls
a minute each, in a shared IP pool**, not the roomier figure older support
pages still show. Attic therefore runs market calls **one at a time, paced
13 seconds start-to-start per host** (about 4.6 a minute), shows the wait on
the page, caches successes in `sessionStorage` for 10 minutes, and retries
a timeout, network blip or 5xx only once — through the same pacing slot.
A 404 is an answer; a **429 stops enrichment immediately with no retry** and
returns a labelled partial. There is no general market-data proxy: the relay accepts no free path,
network, or parameters — only Attic's four Solana reads for this project,
with its own hackathon key in a secret, and the keyless fallback above is
what runs whenever that key is absent or expired. Without the key a wallet
with many unpriced or material tokens can take a few minutes live, while
snapshots are instant. Deterministic Traps and
Ghosts are decided before any holder check is spent. Every cap or failed
check that bites is printed with its observed status (for example
`HTTP 503 x1`, `timeout x1`), and material tokens it touched are held out
as Unchecked rather than counted on price and pool alone.

Snapshots under `data/` were generated locally ahead of time (the charity
snapshot records its call counts: 3 Solana RPC, 1 tokens/multi, 9
token-pools, 15 token-info, 1 simple-price). Local snapshot generation may
use a CoinGecko Analyst-plan key through a private local connector; that key
is not in this repo or the browser; the hosted demo can use the same project
key only from a Worker secret through 31 Dec 2026, and never needs it to
run — keyless and snapshots remain.

## How Solana is used

Plain Solana JSON-RPC, read-only, from the browser:

- `getBalance` — native lamports.
- `getTokenAccountsByOwner` with `jsonParsed` encoding, twice: the SPL
  Token program (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`) and
  Token-2022 (`TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb`).

Accounts are folded into one entry per mint with `BigInt` raw amounts (a
51-million-token spam balance must not lose its tail to float rounding
before we decide whether it matters), empty accounts and their lamports are
counted as rent information, and a live read classifies up to 250 nonzero
mints — canonical mints first, so a cap can never cut the real USDC — with
truncation stated on the page.

The honest caveat, and the small backend it forced: **free public RPCs
mostly refuse browser token-account lookups.** Measured from a clean browser
on 11 Dec 2026, Solana Vibe Station and OnFinality were unreachable,
mainnet-beta and PublicNode answered HTTP 403, and Pocket Network was a node
lottery — one node served SPL accounts, the next excluded SPL itself from its
account indexes. A consumer tool whose main button fails for strangers is not
a product, so the hosted demo's first endpoint is **the Attic relay**
(`attic-rpc.kangmail.pp.ua`): a Cloudflare Worker this project runs in front
of a Helius free-tier key that lives only in a Worker secret. It answers
exactly the two read methods above, for the SPL and Token-2022 programs only,
origin-pinned to the demo, rate-limited per IP, with size caps — a wallet too
large to relay honestly gets a refusal, not a truncation. That is a backend,
deliberately the smallest one that works; "zero backend" would be a lie now,
so Attic does not claim it.

That relay is not a claim you have to take on trust: its code is in this repo
under `worker/` (`worker.js`, its tests, and the `wrangler.toml` it is
deployed with — no account ID and no secret value in any of them). The whole
surface is five routes plus CORS preflight: `POST /` for one JSON-RPC call
(`getBalance`, or `getTokenAccountsByOwner` for the SPL and Token-2022
programs only, parameters shape-checked so nothing else rides along), and
four market reads — `GET /market/simple-price`,
`GET /market/tokens-multi?mints=…` (1–50 validated, unique Solana mints),
`GET /market/token-pools/<mint>`, and `GET /market/token-info/<mint>` — with
every upstream URL rebuilt server-side, so there is no free path, network, or
extra parameter to smuggle through. Every route is origin-pinned to
`https://aboys25.github.io`, rate-limited per IP, and size-capped; upstream
error bodies are never relayed and RPC error text is scrubbed, because either
could echo a keyed URL. The two credentials exist only as Worker secrets,
referenced by name — `SOLANA_RPC_UPSTREAM` and `COINGECKO_API_KEY` — never in
this repo and never in the browser, and a missing secret is an honest 503,
not a fallback to something embedded. `node --test worker/worker.test.mjs`
runs its 12 tests with no network and no real secret (mocked upstream, made-up
dummy strings): origin pinning, method and program allowlists, exact market
routes rebuilt upstream, refusal of free paths and extra parameters, rate
limits, oversized wallets, and upstream failures that never leak the secret
URL or key.

If the relay refuses or is rate-limited, Attic falls through to the public
endpoints that were ever measured answering at all (Pocket Network,
mainnet-beta, PublicNode), each on a short leash so a dead one cannot make
anyone wait half a minute, each given the *whole* wallet read. A node that
serves SPL but cannot index Token-2022 becomes a loudly labelled partial,
never a half-wallet dressed up as a result; if everything refuses, the page
shows exactly which endpoint said what. The snapshot presets need no network
at all, and an Advanced field accepts your own RPC URL, which goes before the
relay — your endpoint, your choice — with the relay only a fallback if yours
refuses. A user-supplied RPC URL may contain their key, so it is kept in page
memory for the session only: never persisted to storage, never printed back.

## Privacy

- Public addresses only. No wallet connection, signing, transactions,
  accounts, analytics, or tracking of any kind.
- Verdicts and totals are computed in your browser, but a live read is not
  private and Attic will not dress it up as such: the public address you
  paste is sent to the Attic relay and on to Helius (or to your own RPC and
  the public fallbacks, if that is the path taken), and the token mints it
  holds go through the relay to CoinGecko while the project key is
  configured, otherwise directly to keyless CoinGecko/GeckoTerminal — as
  any explorer would see them. The relay keeps no database; it forwards two
  wallet read methods and four exact market reads, caches market answers
  30–60 seconds, and
  counts requests per IP for a minute to enforce its rate limit. Snapshot
  presets send nothing anywhere.
- The optional RPC URL stays in memory for the session. The 10-minute
  market-data cache is `sessionStorage` and dies with the tab.
- Snapshot presets use addresses that are public by design: a donation
  address its charity publishes, and Solana's well-known incinerator.

## Limitations, plainly

- **The relay is a free tier, with a free tier's limits.** It is
  rate-limited per IP, answers only the hosted demo's origin, refuses
  responses too large to relay honestly, and rides on a Helius free quota
  that could run dry in a busy month; the public fallbacks behind it refuse
  browsers as a matter of policy. When a live read fails Attic reports
  exactly what each endpoint said and offers snapshots or your own RPC; it
  does not pretend a live read succeeded. The hackathon CoinGecko key, when
  configured in the relay secret, ends 31 Dec 2026; after that market reads
  are the slower paced keyless path and snapshots stay instant.
- **Pools can be stale, concentrated, or strange.** Reserves and 24h
  activity are whatever the feed last saw; bonding-curve and
  concentrated-liquidity pools break the tidy CPMM assumption in both
  directions; concentration figures include pool and curve wallets. Quiet
  Treasure is a prompt to check again, not a celebration.
- **Not a quote, not financial advice.** The estimate is before fees, top
  pool only, no routing. Nothing here says any amount can certainly be
  recovered, and selling anything is a decision for your own wallet and
  judgement.
- **Unindexed tokens have no metadata.** If GeckoTerminal has never heard
  of a mint, there is no name, price, or holder data to show — it lands as
  a Ghost, which is the honest label, but it is a label about our data as
  much as about the token.
- **NFTs are out of scope.** Fungible tokens and NFTs share token accounts
  on Solana; Attic does not value NFTs, may not separate them perfectly,
  and warns when a zero-decimal tiny-count holding looks like one.
- **Caps are real.** 250 mints, 16 pool fallbacks, 12 info lookups per live
  read, all disclosed on the page when they bite. A giant wallet gets an
  honest partial, not a frozen tab.
- **A snapshot is one labelled moment.** Prices move, donations arrive,
  pools drain. Every snapshot carries its timestamp and sources.

## Structure

```
index.html                  the page: hero, presets, method, limits
styles.css                  warm attic, CSS shapes only, no external assets
src/core.js                 pure logic: safe text, pool side, CPMM,
                            verdicts, summary — no network, no DOM
src/api.js                  live data: Attic relay + public Solana RPC
                            fallbacks, keyed CoinGecko relay with paced
                            keyless fallback, caps and labelled partials
src/app.js                  rendering, progress, presets, share card
data/charity-snapshot.json  labelled snapshot, 2026-12-11T10:30:13Z
data/incinerator-snapshot.json  Solana's attic, with its own coverage
tests/                      38 Node tests: pure core + RPC order/fallback and Unchecked regression
assets/                     screenshots
worker/worker.js            the Attic relay itself: five exact routes,
                            origin-pinned, secrets by name only
worker/worker.test.mjs      12 relay tests, mocked upstream, no network
worker/wrangler.toml        deploy config; no account ID, no secret
```

The core is deliberately pure and shared: the browser and the tests import
the same `src/core.js`, so the verdicts a judge sees are the verdicts the
tests pin down.

## Tests

`npm test` — 38 tests, no network, no dependencies (the RPC-order tests
mock `fetch`: relay first, refused relay falls through, your own RPC before
both and never printed back, Token-2022 exclusion stays a labelled partial). They cover the mistakes
this product exists to avoid: quote-side vs base-side pool pricing (and a
pool containing neither), pool names never trusted, fake USDC by symbol and
by name, canonical USDC with freeze/mint authority kept at full gross, a
JARVIS-shaped combination Trap that accuses nobody, concentration alone
never convicting, a TWTR-shaped deep quiet hidden Treasure, Dust and Ghost
boundaries, honeypot flags, the CPMM formula and its limits, offensive /
bidi / control-character names never reaching the page (without censoring
"Classic", "Dickens", or "Scunthorpe"), summaries that exclude Traps and
hidden Traps from wealth, empty-account rent, and no invented rupiah when
the rate is missing.

## Attribution

**Powered by CoinGecko.** Market data from [CoinGecko](https://www.coingecko.com) and
[GeckoTerminal](https://www.geckoterminal.com); balances and token accounts
from [Solana JSON-RPC](https://solana.com/docs/rpc), on the hosted demo
through the project's read-only relay on a [Helius](https://www.helius.dev)
free tier. Verdicts and estimates
are Attic's own arithmetic on that data, not quotes or endorsements from any
of them.

## License

MIT — see [LICENSE](LICENSE). Copyright © 2026 Wildan Nuzul Afandi.
