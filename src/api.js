// Attic live data — browser fetch, read-only end to end.
//
// Honesty rules this file lives by:
//  * Free public Solana RPCs mostly refuse browser token-account lookups.
//    Measured 11 Dec 2026 from a clean browser: Solana Vibe Station and
//    OnFinality unreachable (network/CORS), mainnet-beta and PublicNode
//    HTTP 403, and Pocket Network a node lottery — one node served SPL
//    accounts, the next excluded SPL itself from its account indexes.
//    So the hosted demo's first endpoint is the project's own read-only
//    relay: a Cloudflare Worker in front of a Helius free-tier key that
//    lives only in a Worker secret, answering exactly two methods
//    (getBalance, getTokenAccountsByOwner for SPL / Token-2022),
//    origin-pinned to the demo and rate-limited per IP. That is a small
//    backend and Attic says so; the market half is described below, the
//    snapshot presets need no network at all, and a clone running
//    anywhere else gets a 403 from the relay and falls through to the
//    public endpoints or the visitor's own RPC.
//  * Every endpoint is tried for the WHOLE wallet first, with a short
//    leash on the public fallbacks so a dead one cannot make anyone wait
//    half a minute. One narrow exception: a node that serves SPL but
//    excludes Token-2022 from account secondary indexes (JSON-RPC
//    -32010) is kept only as a last resort and returned loudly labelled
//    partial — never dressed up as the whole wallet. If everything
//    refuses, the caller gets the list of what happened.
//  * A 429 from GeckoTerminal stops enrichment immediately and returns a
//    labelled partial. Hammering a free API helps nobody.
//  * Keyless GeckoTerminal info calls are slow (measured 2.4–4.4 s each,
//    11 Dec 2026) and flaky from a browser: in the first clean-browser
//    relay test 4 of the charity wallet's holder checks failed fast
//    while every combination Trap in that wallet depended on exactly
//    that check, so Traps silently became Dust and the total inflated.
//    That fix held money out, with
//    one retry for a timeout/network/5xx (never a 429 or 404), and a
//    material token whose check still does not land is marked
//    info_status failed/capped/unchecked so core.js holds it out of the
//    careful total as Unchecked. A later clean-browser read still lost
//    5 pool and 4 holder checks, and the old notes did not record their
//    HTTP statuses — a diagnosis gap, not evidence for any one cause.
//    CoinGecko's current keyless docs put CoinGecko and GeckoTerminal at
//    roughly 5 calls/minute each in a shared IP pool — minutes per wallet.
//    With Wildan's approval (11 Dec 2026) the hosted demo therefore asks
//    the same relay first for four exact CoinGecko Pro reads, using this
//    hackathon project's own Analyst key held only in a Worker secret
//    (allowlisted Solana shapes, no free path, short cache; access ends
//    31 Dec 2026). Any relay refusal — no secret yet, expired key, rate
//    limit, network — disables it for the rest of that read and falls back
//    to the sequential keyless calls below, paced per host under the
//    published rate. A 404 stays an answer either way. Deterministic Traps
//    (borrowed famous
//    names) and Ghosts (no market) are decided before any info call is
//    spent on them.
//  * A user-supplied RPC URL may contain their key, so it is used for this
//    session's requests only: never persisted, never printed back. If a
//    visitor pastes one it goes before the relay — their endpoint, their
//    choice — and the relay is only a fallback if theirs refuses.

import {
  BUILD_VERSION,
  CANONICAL_MINTS,
  THRESHOLDS,
  impersonationReason,
  isCanonicalMint,
  normalizePool,
  num,
  sanitizeText,
} from "./core.js?v=20261211-4";

export const RPC_ENDPOINTS = Object.freeze([
  // The project's own read-only relay first (see header). Verified from
  // outside 11 Dec 2026 12:56Z: balance 1.07 s, SPL 33 accounts 1.99 s,
  // Token-2022 7 accounts 1.30 s for the charity wallet. The longer leash
  // covers the Worker's own 15 s upstream timeout, so a slow upstream
  // comes back as an honest 502 instead of a client-side guess.
  { label: "Attic relay (Helius)", url: "https://attic-rpc.kangmail.pp.ua/", timeoutMs: 18000 },
  // Public fallbacks, short leashes, only the ones ever measured answering
  // at all. Vibe Station and OnFinality were unreachable from a clean
  // browser twice on 11 Dec 2026 and are pruned rather than kept as
  // decoration that costs waiting time.
  { label: "Pocket Network public", url: "https://solana.api.pocket.network", timeoutMs: 8000 },
  { label: "Solana mainnet-beta", url: "https://api.mainnet-beta.solana.com", timeoutMs: 6000 },
  { label: "PublicNode", url: "https://solana-rpc.publicnode.com", timeoutMs: 6000 },
]);

const SPL_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const MARKET_RELAY = "https://attic-rpc.kangmail.pp.ua/market";
const GECKOTERMINAL = "https://api.geckoterminal.com/api/v2";
const COINGECKO_SIMPLE =
  "https://api.coingecko.com/api/v3/simple/price?ids=usd-coin,solana&vs_currencies=usd,idr&include_last_updated_at=true";

export const LIMITS = Object.freeze({
  maxMints: 250, // classified nonzero mints per live read
  multiBatch: 50, // GeckoTerminal tokens/multi batch size
  poolFallbacks: 16, // per-token pool lookups for price-null tokens
  infoLookups: 12, // per-token info lookups for material candidates
  cacheMs: 10 * 60 * 1000,
  rpcTimeoutMs: 12000,
  // Keyless GeckoTerminal answered in 2.4–4.4 s when measured; 12 s is a
  // generous leash that still lets one retry fit in a human wait. The old
  // 25 s meant a hung call ate the whole read.
  httpTimeoutMs: 12000,
  // Current keyless docs: ~5 calls/minute per host, shared by IP and
  // dynamic. 13 s start-to-start is about 4.6/minute; cache hits are free.
  politeDelayMs: 13000,
  marketConcurrency: 1, // never burst a shared keyless pool
});

/** Base58, 32–44 chars, none of the look-alike characters 0 O I l. */
export function isValidSolanaAddress(value) {
  if (typeof value !== "string") return false;
  const v = value.trim();
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchJson(url, { timeoutMs = LIMITS.httpTimeoutMs, ...init } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err?.name === "AbortError") throw new HttpError(0, "timed out");
    // Browsers report CORS and network failures identically and vaguely.
    throw new HttpError(0, "unreachable from the browser (network or CORS)");
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    throw new HttpError(response.status, `HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new HttpError(response.status, "answered with something that was not JSON");
  }
}

// --- session cache (GeckoTerminal / CoinGecko GETs only) --------------------
// The key carries BUILD_VERSION, so a newer build never reuses answers an
// older build cached in the same tab. Only successful bodies are written
// (cacheWrite runs after politeGet's attempts), so a timeout, 429 or 404
// can never be replayed later as if it were data.

function cacheRead(url) {
  try {
    const raw = sessionStorage.getItem(`attic:${BUILD_VERSION}:${url}`);
    if (!raw) return null;
    const { at, body } = JSON.parse(raw);
    if (Date.now() - at > LIMITS.cacheMs) return null;
    return body;
  } catch {
    return null; // no sessionStorage (tests, strict privacy modes) is fine
  }
}

function cacheWrite(url, body) {
  try {
    sessionStorage.setItem(`attic:${BUILD_VERSION}:${url}`, JSON.stringify({ at: Date.now(), body }));
  } catch {
    /* quota or privacy mode — caching is a courtesy, not a requirement */
  }
}

const nextCallAtByHost = new Map();
let marketPacingMs = LIMITS.politeDelayMs;

/** Tests only: prove pacing without waiting real minutes. The UI never calls this. */
export function _setMarketPacingMsForTests(ms) {
  marketPacingMs = Math.max(0, Number(ms) || 0);
  nextCallAtByHost.clear();
}

export function failureLabel(err) {
  if (err instanceof HttpError && err.status > 0) return `HTTP ${err.status}`;
  if (/timed out/i.test(err?.message ?? "")) return "timeout";
  if (/unreachable/i.test(err?.message ?? "")) return "network/CORS";
  return sanitizeText(err?.message ?? "unknown failure", 80);
}

function failureSummary(labels) {
  const counts = new Map();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].map(([label, n]) => `${label} x${n}`).join(", ");
}

/**
 * One polite GET: session cache first, then a per-host start slot. Every
 * uncached attempt, including the single transient retry, reserves a new
 * slot, so retries cannot become a storm. 429 and 404 pass straight up:
 * a rate limit stops enrichment, and a 404 is an answer, not a hiccup.
 */
async function politeGet(url, calls, counterKey, progress = null) {
  const cached = cacheRead(url);
  if (cached !== null) return cached;
  const host = new URL(url).host;
  const attempt = async () => {
    const startAt = Math.max(Date.now(), nextCallAtByHost.get(host) ?? 0);
    nextCallAtByHost.set(host, startAt + marketPacingMs);
    const waitMs = startAt - Date.now();
    if (waitMs > 0) {
      if (waitMs >= 1000) {
        progress?.({
          step: "pacing",
          message: `Pacing keyless ${host.includes("geckoterminal") ? "GeckoTerminal" : "CoinGecko"} calls to its published ~5/minute limit — next check in ${Math.ceil(waitMs / 1000)}s…`,
        });
      }
      await sleep(waitMs);
    }
    calls[counterKey] = (calls[counterKey] ?? 0) + 1;
    return fetchJson(url, { headers: { accept: "application/json" } });
  };
  let body;
  try {
    body = await attempt();
  } catch (err) {
    const transient = err instanceof HttpError && (err.status === 0 || err.status >= 500);
    if (!transient) throw err;
    body = await attempt(); // paced again; a second failure is labelled by caller
  }
  cacheWrite(url, body);
  return body;
}

/**
 * Market data, relay first. `state` lives for one wallet read: the first
 * relay refusal (503 not configured, 401/403 expired key, 429, 5xx or
 * network) is noted once and every later call goes straight to the paced
 * keyless path, so a dead key can never become a retry storm. A relay 404
 * is CoinGecko's answer for that mint and is not re-asked keyless.
 */
async function marketGet(state, relayPath, keylessUrl, calls, counterKey, progress = null) {
  const cached = cacheRead(keylessUrl);
  if (cached !== null) return cached;
  if (state?.relayMarket !== "off") {
    try {
      calls.attic_market_relay = (calls.attic_market_relay ?? 0) + 1;
      const body = await fetchJson(`${MARKET_RELAY}${relayPath}`, { headers: { accept: "application/json" } });
      if (state) state.relayMarket = "on";
      cacheWrite(keylessUrl, body);
      return body;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) throw err;
      if (state && state.relayMarket !== "off") {
        state.relayMarket = "off";
        state.notes?.push(
          `The keyed CoinGecko market relay would not serve this read (${failureLabel(err)} — not configured yet, expired after 31 Dec 2026, rate-limited, or unreachable), so market checks fell back to keyless CoinGecko/GeckoTerminal, paced under the published ~5/minute limit. Slower, same rules, nothing guessed.`,
        );
        progress?.({ step: "pacing", message: "Market relay unavailable — continuing keyless, paced…" });
      }
    }
  }
  return politeGet(keylessUrl, calls, counterKey, progress);
}

/**
 * Run lookups a few at a time, reporting completions honestly. The first
 * rate limit stops new work from starting and is rethrown once the calls
 * already in flight have settled, so nothing is left half-labelled.
 */
async function mapLimit(items, limit, worker, onDone) {
  let index = 0;
  let done = 0;
  let rateLimit = null;
  const run = async () => {
    while (index < items.length && !rateLimit) {
      const item = items[index];
      index += 1;
      try {
        await worker(item);
      } catch (err) {
        if (isRateLimit(err)) rateLimit = err;
        else throw err;
      }
      done += 1;
      onDone?.(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  if (rateLimit) throw rateLimit;
}

const isRateLimit = (err) => err instanceof HttpError && err.status === 429;

// --- Solana JSON-RPC ----------------------------------------------------------

async function rpcCall(endpoint, method, params, calls) {
  calls.solana_rpc = (calls.solana_rpc ?? 0) + 1;
  const body = await fetchJson(endpoint.url, {
    method: "POST",
    timeoutMs: endpoint.timeoutMs ?? LIMITS.rpcTimeoutMs,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (body?.error) {
    const message = sanitizeText(body.error.message ?? "RPC error", 160);
    throw new HttpError(body.error.code ?? 0, `${method}: ${message}`);
  }
  if (!("result" in (body ?? {}))) throw new HttpError(0, `${method}: empty answer`);
  return body.result;
}

async function readWalletFromEndpoint(endpoint, address, calls, progress) {
  progress({ step: "rpc", message: `Asking ${endpoint.label} for the balance…` });
  const balance = await rpcCall(endpoint, "getBalance", [address], calls);
  const lamports = num(balance?.value);
  if (lamports === null) throw new HttpError(0, "getBalance: no balance in the answer");

  const programs = [
    { key: "spl", id: SPL_PROGRAM, label: "SPL token accounts" },
    { key: "token2022", id: TOKEN_2022_PROGRAM, label: "Token-2022 accounts" },
  ];
  const accountsByProgram = {};
  const missingPrograms = [];
  for (const program of programs) {
    progress({ step: "rpc", message: `Reading ${program.label} from ${endpoint.label}…` });
    let result;
    try {
      result = await rpcCall(
        endpoint,
        "getTokenAccountsByOwner",
        [address, { programId: program.id }, { encoding: "jsonParsed" }],
        calls,
      );
    } catch (err) {
      // -32010 "excluded from account secondary indexes" is a node
      // configuration fact, not a transient refusal. For Token-2022 only,
      // and only after SPL already answered, keep this as a labelled
      // partial candidate; the caller still tries every other endpoint
      // for a full read before settling for it.
      if (
        program.key === "token2022" &&
        Array.isArray(accountsByProgram.spl) &&
        err instanceof HttpError &&
        err.status === -32010
      ) {
        missingPrograms.push(program.key);
        accountsByProgram[program.key] = [];
        continue;
      }
      throw err;
    }
    if (!Array.isArray(result?.value)) {
      throw new HttpError(0, `getTokenAccountsByOwner (${program.key}): no account list`);
    }
    accountsByProgram[program.key] = result.value;
  }
  return { lamports, accountsByProgram, missingPrograms };
}

/**
 * Fold raw token accounts into one entry per mint. Raw amounts are summed
 * with BigInt — a 51-million-token spam balance must not lose its tail to
 * float rounding before we have even decided whether it matters.
 */
function aggregateAccounts(accountsByProgram) {
  const byMint = new Map();
  let total = 0;
  let empty = 0;
  let emptyRentLamports = 0;
  let unreadable = 0;
  let nonzeroAccounts = 0;
  const perProgram = {};

  for (const [program, entries] of Object.entries(accountsByProgram)) {
    perProgram[program] = entries.length;
    for (const entry of entries) {
      total += 1;
      const info = entry?.account?.data?.parsed?.info;
      const tokenAmount = info?.tokenAmount;
      if (!info?.mint || tokenAmount?.amount === undefined) {
        unreadable += 1;
        continue;
      }
      let raw;
      try {
        raw = BigInt(tokenAmount.amount);
      } catch {
        unreadable += 1;
        continue;
      }
      if (raw === 0n) {
        empty += 1;
        emptyRentLamports += num(entry.account.lamports) ?? 0;
        continue;
      }
      nonzeroAccounts += 1;
      const existing = byMint.get(info.mint);
      if (existing) {
        existing.raw += raw;
        existing.account_count += 1;
        if (!existing.programs.includes(program)) existing.programs.push(program);
      } else {
        byMint.set(info.mint, {
          mint: info.mint,
          raw,
          decimals: num(tokenAmount.decimals) ?? 0,
          account_count: 1,
          programs: [program],
        });
      }
    }
  }

  const tokens = [...byMint.values()].map((t) => ({
    mint: t.mint,
    amount_raw: t.raw.toString(),
    decimals: t.decimals,
    amount: Number(t.raw) / 10 ** t.decimals,
    account_count: t.account_count,
    programs: t.programs,
    name: null,
    symbol: null,
    coingecko_coin_id: null,
    price_usd: null,
    wallet_visible_price_usd: null,
    price_source: null,
    total_reserve_usd: null,
    volume_h24_usd: null,
    pool: null,
    info: null,
    info_status: null,
  }));
  // Canonical mints first so a cap can never cut the real USDC; the rest
  // keep RPC order, because before pricing there is no honest ranking.
  tokens.sort((a, b) => Number(isCanonicalMint(b.mint)) - Number(isCanonicalMint(a.mint)));

  return { tokens, total, empty, emptyRentLamports, unreadable, nonzeroAccounts, perProgram };
}

// --- CoinGecko simple price (SOL + rupiah) ------------------------------------

async function readFx(state, calls, notes, progress) {
  progress({ step: "fx", message: "Getting the SOL price and the rupiah rate from CoinGecko…" });
  try {
    const body = await marketGet(state, "/simple-price", COINGECKO_SIMPLE, calls, "coingecko_simple_price", progress);
    const solUsd = num(body?.solana?.usd);
    const usdcUsd = num(body?.["usd-coin"]?.usd);
    const usdcIdr = num(body?.["usd-coin"]?.idr);
    const updated = num(body?.solana?.last_updated_at) ?? num(body?.["usd-coin"]?.last_updated_at);
    return {
      price_usd: solUsd,
      // Rupiah per dollar, derived through USDC so both legs come from the
      // same CoinGecko answer at the same moment.
      idr_per_usd: usdcUsd && usdcIdr ? usdcIdr / usdcUsd : null,
      fx_updated_at: updated ? new Date(updated * 1000).toISOString() : null,
    };
  } catch {
    notes.push(
      "CoinGecko's simple-price call failed, so the SOL dollar value and rupiah figures are unavailable this time. Token pricing below still stands on its own.",
    );
    return { price_usd: null, idr_per_usd: null, fx_updated_at: null };
  }
}

// --- GeckoTerminal enrichment ---------------------------------------------------

function bestPool(records, mint) {
  let best = null;
  for (const record of records ?? []) {
    const pool = normalizePool(record, mint);
    if (!pool) continue;
    if (!best || (pool.reserve_usd ?? -1) > (best.reserve_usd ?? -1)) best = pool;
  }
  return best;
}

function applyPoolPrice(token) {
  if (token.price_usd === null && token.pool?.price_usd) {
    token.price_usd = token.pool.price_usd;
    token.price_source = "pool-spot";
  }
}

async function enrichWithMulti(state, tokens, calls, progress) {
  const byMint = new Map(tokens.map((t) => [t.mint, t]));
  const batches = [];
  for (let i = 0; i < tokens.length; i += LIMITS.multiBatch) {
    batches.push(tokens.slice(i, i + LIMITS.multiBatch));
  }
  for (const [index, batch] of batches.entries()) {
    progress({
      step: "prices",
      message: `Pricing tokens with GeckoTerminal (batch ${index + 1} of ${batches.length})…`,
      current: index + 1,
      total: batches.length,
    });
    const mints = batch.map((t) => t.mint).join(",");
    let body;
    try {
      body = await marketGet(state, `/tokens-multi?mints=${mints}`,
        `${GECKOTERMINAL}/networks/solana/tokens/multi/${mints}?include=top_pools`,
        calls,
        "geckoterminal_tokens_multi", progress,
      );
    } catch (err) {
      // A batch GeckoTerminal has never heard of is information, not a
      // failure of the whole read. Rate limits still stop everything.
      if (err instanceof HttpError && err.status === 404) continue;
      throw err;
    }
    const included = new Map((body?.included ?? []).map((r) => [r.id, r]));
    const includedPools = (body?.included ?? []).filter((r) => r.type === "pool");
    for (const record of body?.data ?? []) {
      const mint = record.attributes?.address ??
        (typeof record.id === "string" ? record.id.replace(/^solana_/, "") : null);
      const token = byMint.get(mint);
      if (!token) continue;
      const a = record.attributes ?? {};
      token.name = a.name ?? token.name;
      token.symbol = a.symbol ?? token.symbol;
      token.coingecko_coin_id = a.coingecko_coin_id ?? null;
      token.wallet_visible_price_usd = num(a.price_usd);
      token.total_reserve_usd = num(a.total_reserve_in_usd ?? a.total_reserve_usd);
      token.volume_h24_usd = num(a.volume_usd?.h24 ?? a.volume_h24_usd);
      if (token.wallet_visible_price_usd !== null) {
        token.price_usd = token.wallet_visible_price_usd;
        token.price_source = "geckoterminal";
      }
      const related = (record.relationships?.top_pools?.data ?? [])
        .map((ref) => included.get(ref.id))
        .filter(Boolean);
      token.pool = bestPool(related.length ? related : includedPools, mint);
      applyPoolPrice(token);
    }
  }
}

async function enrichWithPoolFallbacks(state, tokens, calls, notes, progress) {
  // The hidden-money step: wallet pricing said nothing, so go and look at
  // the pools directly. Capped and prioritised by known reserve, because
  // a keyless API owes us nothing.
  const candidates = tokens
    .filter((t) => t.price_usd === null)
    .sort((a, b) => (b.total_reserve_usd ?? -1) - (a.total_reserve_usd ?? -1));
  const chosen = candidates.slice(0, LIMITS.poolFallbacks);
  if (candidates.length > chosen.length) {
    notes.push(
      `${candidates.length - chosen.length} unpriced tokens were not checked pool-by-pool (live cap: ${LIMITS.poolFallbacks}, biggest known reserves first). They may hide something; this read does not claim otherwise.`,
    );
  }
  const failures = [];
  await mapLimit(
    chosen,
    LIMITS.marketConcurrency,
    async (token) => {
      let body;
      try {
        body = await marketGet(state, `/token-pools/${token.mint}`,
          `${GECKOTERMINAL}/networks/solana/tokens/${token.mint}/pools?include=base_token,quote_token,dex&page=1`,
          calls,
          "geckoterminal_token_pools", progress,
        );
      } catch (err) {
        if (isRateLimit(err)) throw err;
        // A 404 is GeckoTerminal saying it has no pool page for this mint;
        // anything else after the retry is a check that did not land, and
        // the notes say so instead of dressing it up as a proven Ghost.
        if (!(err instanceof HttpError && err.status === 404)) failures.push(failureLabel(err));
        return;
      }
      const pool = bestPool(body?.data ?? [], token.mint);
      if (pool) {
        token.pool = pool;
        applyPoolPrice(token);
      }
    },
    (done, total) =>
      progress({
        step: "pools",
        message: `Wallet pricing shows $0 — checking live pools directly (${done} of ${total})…`,
        current: done,
        total,
      }),
  );
  if (failures.length) {
    notes.push(
      `${failures.length} direct pool check${failures.length === 1 ? "" : "s"} did not answer (${failureSummary(failures)}; transient failures were retried once, paced), so those tokens stay unpriced in this read rather than proven dead. Trying again in a minute may find more.`,
    );
  }
}

function normalizeInfo(body) {
  const a = body?.data?.attributes ?? body?.attributes ?? null;
  if (!a) return null;
  const holders = a.holders ?? {};
  return {
    gt_score: num(a.gt_score),
    is_honeypot: a.is_honeypot ?? "unknown",
    is_nsfw: a.is_nsfw ?? a.nsfw ?? false,
    mint_authority: a.mint_authority ?? null,
    freeze_authority: a.freeze_authority ?? null,
    holders_count: num(a.holders_count ?? holders.count),
    top10_percentage: num(
      a.top10_percentage ??
        holders.distribution_percentage?.top_10 ??
        holders.top_10_percentage ??
        holders.top10_percentage,
    ),
    developer_holding_percentage: num(
      a.developer_holding_percentage ?? holders.developer_holding_percentage,
    ),
    gt_verified: Boolean(a.gt_verified ?? a.verified ?? false),
  };
}

/** Spot gross from whatever price actually landed, or 0. */
function grossOf(t) {
  const price = t.price_usd ?? t.pool?.price_usd ?? null;
  return price !== null && t.amount > 0 ? price * t.amount : 0;
}

/**
 * A token needs the holder check only when the answer can change money:
 * material spot value, a real market behind it, and not already decided
 * deterministically. Canonical mints, borrowed famous names (Trap on
 * sight) and puddle pools (Ghost) never consume a check.
 */
function needsInfoCheck(t) {
  if (isCanonicalMint(t.mint) || t.info) return false;
  if (grossOf(t) < THRESHOLDS.treasureGrossUsd) return false;
  if (impersonationReason(t)) return false;
  const bestReserve = Math.max(t.pool?.reserve_usd ?? 0, t.total_reserve_usd ?? 0);
  return bestReserve >= THRESHOLDS.ghostReserveUsd;
}

/**
 * Whatever enrichment managed, no material token may reach the verdicts
 * with a silently missing holder check. Anything still unmarked here was
 * never reached — a rate limit or an early stop — and core.js holds it
 * out of the total as Unchecked.
 */
function markUnchecked(tokens) {
  for (const t of tokens) {
    if (!t.info_status && needsInfoCheck(t)) t.info_status = "unchecked";
  }
}

async function enrichWithInfo(state, tokens, calls, notes, progress) {
  // Security checks are the expensive part of a keyless read, so spend them
  // where a verdict can actually change: material spot value, not crumbs.
  const candidates = tokens.filter(needsInfoCheck).sort((a, b) => grossOf(b) - grossOf(a));
  const chosen = candidates.slice(0, LIMITS.infoLookups);
  for (const t of candidates.slice(LIMITS.infoLookups)) t.info_status = "capped";
  if (candidates.length > chosen.length) {
    notes.push(
      `Holder and authority checks ran on the ${chosen.length} most material tokens (live cap); ${candidates.length - chosen.length} smaller material tokens are held out as Unchecked rather than counted on price and pool alone.`,
    );
  }
  const failures = [];
  await mapLimit(
    chosen,
    LIMITS.marketConcurrency,
    async (token) => {
      try {
        const body = await marketGet(state, `/token-info/${token.mint}`,
          `${GECKOTERMINAL}/networks/solana/tokens/${token.mint}/info`,
          calls,
          "geckoterminal_token_info", progress,
        );
        token.info = normalizeInfo(body);
        if (!token.info) throw new HttpError(0, "info page carried no attributes");
        token.info_status = "checked";
        const a = body?.data?.attributes ?? {};
        token.name = token.name ?? a.name ?? null;
        token.symbol = token.symbol ?? a.symbol ?? null;
        token.coingecko_coin_id = token.coingecko_coin_id ?? a.coingecko_coin_id ?? null;
      } catch (err) {
        if (isRateLimit(err)) throw err;
        token.info = null;
        token.info_status = "failed";
        failures.push(failureLabel(err));
      }
    },
    (done, total) =>
      progress({
        step: "info",
        message: `Checking holders, authorities and honeypot flags (${done} of ${total})…`,
        current: done,
        total,
      }),
  );
  if (failures.length) {
    notes.push(
      `${failures.length} holder/authority check${failures.length === 1 ? "" : "s"} did not answer (${failureSummary(failures)}; transient failures were retried once, paced). Those tokens are held out as Unchecked and excluded from the careful total — a missing answer is not evidence of safety.`,
    );
  }
}

// --- The live read ---------------------------------------------------------------

/**
 * Read a public wallet live. Resolves to { ok: true, wallet, partial } or
 * { ok: false, error, failures } — failures lists every RPC endpoint and
 * what it said, so the UI can be honest instead of apologetic.
 */
export async function fetchLiveWallet(addressInput, { rpcUrl = null, onProgress = null } = {}) {
  const progress = (event) => {
    try {
      onProgress?.(event);
    } catch {
      /* a broken progress listener must not break the read */
    }
  };
  const address = typeof addressInput === "string" ? addressInput.trim() : "";
  if (!isValidSolanaAddress(address)) {
    return {
      ok: false,
      error:
        "That does not look like a Solana address. It should be 32–44 base58 characters — no spaces, and never a seed phrase or private key.",
      failures: [],
    };
  }

  const calls = {};
  const notes = [];
  const endpoints = [];
  if (rpcUrl && /^https?:\/\//i.test(rpcUrl.trim())) {
    endpoints.push({ label: "your RPC", url: rpcUrl.trim() });
  } else if (rpcUrl) {
    notes.push("The RPC URL provided was not an http(s) URL, so it was ignored.");
  }
  endpoints.push(...RPC_ENDPOINTS);

  let read = null;
  let usedEndpoint = null;
  let partialCandidate = null;
  const failures = [];
  for (const endpoint of endpoints) {
    try {
      const attempt = await readWalletFromEndpoint(endpoint, address, calls, progress);
      if (attempt.missingPrograms?.length) {
        partialCandidate ??= { read: attempt, endpoint };
        progress({
          step: "rpc",
          message: `${endpoint.label} served SPL accounts but cannot index Token-2022. Keeping that as a labelled fallback and trying the rest for the whole wallet…`,
        });
        continue;
      }
      read = attempt;
      usedEndpoint = endpoint;
      break;
    } catch (err) {
      failures.push({
        label: endpoint.label,
        status: err instanceof HttpError ? err.status : 0,
        message: sanitizeText(err?.message ?? "failed", 200),
      });
      progress({
        step: "rpc",
        message: `${endpoint.label} would not serve the whole wallet (${failures.at(-1).message}). Trying the next…`,
      });
    }
  }
  let rpcPartial = false;
  if (!read && partialCandidate) {
    read = partialCandidate.read;
    usedEndpoint = partialCandidate.endpoint;
    rpcPartial = true;
    notes.push(
      `Token-2022 accounts were NOT read: ${usedEndpoint.label} excludes that program from its account indexes, and no other endpoint tried would serve the whole wallet from this browser. Every count and total below covers SOL plus SPL token accounts only, so treat the result as a floor. Your own RPC URL (under Advanced) usually reads both programs.`,
    );
  }
  if (!read) {
    return {
      ok: false,
      error:
        "No RPC we tried would serve this wallet from the browser — the Attic relay included (it is rate-limited, answers only the hosted demo, and refuses wallets too large to relay honestly), and free public endpoints throttle token-account lookups as a matter of policy. Exactly what each one said is listed below. The snapshot presets still work, and your own RPC URL (under Advanced) usually fixes live reads.",
      failures,
    };
  }

  const aggregated = aggregateAccounts(read.accountsByProgram);
  const truncated = aggregated.tokens.length > LIMITS.maxMints;
  const tokens = aggregated.tokens.slice(0, LIMITS.maxMints);
  if (truncated) {
    notes.push(
      `This wallet holds ${aggregated.tokens.length} nonzero mints; a live read classifies the first ${LIMITS.maxMints} (canonical mints first). The rest are not counted anywhere below.`,
    );
  }
  if (aggregated.unreadable > 0) {
    notes.push(`${aggregated.unreadable} token accounts came back in a shape Attic could not parse and were skipped.`);
  }
  progress({
    step: "rpc",
    message: `${usedEndpoint.label} answered: ${aggregated.total} token accounts, ${aggregated.tokens.length} nonzero mints, ${aggregated.empty} empty.`,
  });

  const marketState = { relayMarket: "unknown", notes };
  const fx = await readFx(marketState, calls, notes, progress);

  let partial = rpcPartial;
  try {
    if (tokens.length) await enrichWithMulti(marketState, tokens, calls, progress);
    await enrichWithPoolFallbacks(marketState, tokens, calls, notes, progress);
    await enrichWithInfo(marketState, tokens, calls, notes, progress);
  } catch (err) {
    partial = true;
    if (isRateLimit(err)) {
      notes.push(
        "Keyless GeckoTerminal rate-limited this browser (HTTP 429, no retry was attempted), so enrichment stopped where it stood. Tokens below may be missing prices, pools or holder checks — treat this as a partial read and try again in a minute.",
      );
      progress({ step: "partial", message: "Rate-limited by GeckoTerminal — showing the honest partial." });
    } else {
      notes.push(
        `Token enrichment stopped early (${sanitizeText(err?.message ?? "network error", 160)}). What is below is what was actually fetched, nothing more.`,
      );
      progress({ step: "partial", message: "Enrichment stopped early — showing what was actually fetched." });
    }
  }

  markUnchecked(tokens);
  if (tokens.some((t) => ["failed", "capped", "unchecked"].includes(t.info_status))) {
    partial = true; // money was held out for want of an answer; say so up top
  }

  notes.push(
    "Spot values are arithmetic, not money in hand: the careful estimate assumes selling into the top pool only, before fees, and nothing here says any amount can certainly be recovered.",
    "Fungible tokens and NFTs share token accounts on Solana; Attic does not separate NFTs perfectly and makes no NFT claim.",
    "Empty-account rent is information only; Attic never closes accounts, connects a wallet, or signs anything.",
  );

  return {
    ok: true,
    partial,
    wallet: {
      schema_version: 1,
      kind: "wallet-snapshot",
      label: null,
      address,
      generated_at: new Date().toISOString(),
      mode: "live",
      sources: [
        `Solana JSON-RPC (${usedEndpoint.label})`,
        marketState.relayMarket === "on"
          ? "CoinGecko Pro onchain + simple price (Attic relay)"
          : "GeckoTerminal (CoinGecko) keyless + CoinGecko simple price",
      ],
      sol: {
        lamports: read.lamports,
        amount: read.lamports / 1e9,
        price_usd: fx.price_usd,
        idr_per_usd: fx.idr_per_usd,
        fx_updated_at: fx.fx_updated_at,
      },
      accounts: {
        total: aggregated.total,
        nonzero: aggregated.nonzeroAccounts,
        empty: aggregated.empty,
        empty_rent_lamports: aggregated.emptyRentLamports,
        spl: aggregated.perProgram.spl ?? 0,
        token2022: aggregated.perProgram.token2022 ?? 0,
        truncated,
        classified: tokens.length,
      },
      tokens,
      notes,
      calls,
    },
  };
}

export { CANONICAL_MINTS };
