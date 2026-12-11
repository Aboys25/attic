// Attic relay — deployed as attic-rpc on kangmail.pp.ua (11 Dec 2026,
// Wildan's decision). Two narrow jobs for the GitHub Pages demo, neither a
// general proxy:
//  * POST / — one JSON-RPC call, <= 2 KB body; getBalance and
//    getTokenAccountsByOwner (SPL / Token-2022 only), Helius secret
//  * GET /market/... — four exact CoinGecko Pro reads Attic itself needs
//    (SOL/USDC simple price, Solana token multi/pools/info), hackathon key
//    only in COINGECKO_API_KEY, short cache; 503 until Wildan pastes it
//  * Origin pinned to the Pages site; CORS answered here, not upstream
//  * upstream URL (which may carry a free-tier key) lives in the Worker
//    secret SOLANA_RPC_UPSTREAM — never in the browser, never in git
//  * per-IP soft rate limit via Cache API (best effort per colo; pair with
//    a Cloudflare WAF rate-limit rule if abuse ever shows up)
//  * response capped; a wallet too big to relay honestly gets a 413

const ORIGIN = "https://aboys25.github.io";
const PROGRAMS = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY = 2048;
const MAX_RESPONSE = 4 * 1024 * 1024;
const RATE_PER_MINUTE = 30;
const MARKET_RATE_PER_MINUTE = 120;
const MARKET_MAX_RESPONSE = 2 * 1024 * 1024;

const cors = {
  "access-control-allow-origin": ORIGIN,
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
  vary: "Origin",
};
const reply = (body, status = 200, extra = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
const fail = (status, message) => reply({ jsonrpc: "2.0", id: 1, error: { code: status, message } }, status);

const COMMITMENTS = new Set(["processed", "confirmed", "finalized"]);
// Plain object whose keys are a subset of `allowed`, with a sane commitment.
function validOptions(value, allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!Object.keys(value).every((k) => allowed.includes(k))) return false;
  return value.commitment === undefined || COMMITMENTS.has(value.commitment);
}

function validCall(call) {
  if (!call || typeof call !== "object" || Array.isArray(call) || call.jsonrpc !== "2.0") return false;
  if (!Array.isArray(call.params)) return false;
  const [address, second, options] = call.params;
  if (typeof address !== "string" || !ADDRESS.test(address)) return false;
  if (call.method === "getBalance") {
    // [address] or [address, { commitment? }] — nothing else rides along.
    return call.params.length === 1 ||
      (call.params.length === 2 && validOptions(second, ["commitment"]));
  }
  if (call.method !== "getTokenAccountsByOwner") return false;
  // Exactly [address, { programId }, { encoding: "jsonParsed", commitment? }].
  return call.params.length === 3 &&
    validOptions(second, ["programId"]) && PROGRAMS.has(second.programId) &&
    validOptions(options, ["encoding", "commitment"]) && options.encoding === "jsonParsed";
}

// The dashboard secret is pasted by a human, so accept the shapes a human
// plausibly pastes — full https URL, Helius host without the scheme, or a
// bare API key — with stray spaces or wrapping quotes forgiven. Anything
// else is "not configured"; the value itself is never logged or echoed.
function normalizeUpstream(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  while (value.length >= 2 && "\"'`".includes(value[0]) && value.at(-1) === value[0]) {
    value = value.slice(1, -1).trim();
  }
  if (!value || /\s/.test(value)) return null;
  if (/^https:\/\//i.test(value)) {
    try { return new URL(value).hostname ? value : null; } catch { return null; }
  }
  if (/^(?:[a-z0-9-]+\.)*helius-rpc\.com(?::\d+)?(?:[/?#].*)?$/i.test(value)) {
    const url = `https://${value}`;
    try { return new URL(url).hostname ? url : null; } catch { return null; }
  }
  // Bare token: no slash, no query/fragment punctuation — treat as the key.
  if (/^[A-Za-z0-9][A-Za-z0-9._\-~]*$/.test(value)) {
    return `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(value)}`;
  }
  return null;
}

// Upstream error text must never carry the secret URL or its key back out.
function scrub(message, upstreamUrl) {
  let text = String(message ?? "RPC error").slice(0, 300);
  if (upstreamUrl && text.includes(upstreamUrl)) text = text.split(upstreamUrl).join("[upstream]");
  try {
    const key = new URL(upstreamUrl).searchParams.get("api-key");
    if (key) text = text.split(key).join("[hidden]");
  } catch { /* no parseable upstream, nothing extra to scrub */ }
  return text.replace(/api-key=[^&\s"']+/gi, "api-key=[hidden]");
}

async function rateLimited(request, ctx, bucket = "rpc", limit = RATE_PER_MINUTE) {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const minute = Math.floor(Date.now() / 60000);
  const key = new Request(`https://attic-rate.invalid/${bucket}/${ip}/${minute}`);
  const cache = caches.default;
  const seen = await cache.match(key);
  const count = seen ? Number(await seen.text()) + 1 : 1;
  ctx.waitUntil(cache.put(key, new Response(String(count), { headers: { "cache-control": "max-age=70" } })));
  return count > limit;
}

// --- CoinGecko market reads (exact Attic shapes only) -----------------------
// Paths verified 11 Dec 2026 against CoinGecko docs and one small Pro call
// each through the VM helper (all HTTP 200). The browser never supplies an
// upstream path or parameters beyond validated Solana mints: every upstream
// URL is rebuilt here, Solana only, so this cannot become a CoinGecko proxy.
function marketRoute(url) {
  const keys = [...url.searchParams.keys()];
  const only = (allowed) => keys.length === allowed.length && allowed.every((k) => url.searchParams.has(k));
  if (url.pathname === "/market/simple-price" && only([])) {
    return { cacheSeconds: 30, path: "/api/v3/simple/price?ids=usd-coin,solana&vs_currencies=usd,idr&include_last_updated_at=true" };
  }
  if (url.pathname === "/market/tokens-multi" && only(["mints"])) {
    const mints = (url.searchParams.get("mints") ?? "").split(",");
    if (mints.length < 1 || mints.length > 50 || new Set(mints).size !== mints.length ||
        !mints.every((m) => ADDRESS.test(m))) return null;
    return { cacheSeconds: 30, path: `/api/v3/onchain/networks/solana/tokens/multi/${mints.join(",")}?include=top_pools` };
  }
  const match = url.pathname.match(/^\/market\/token-(pools|info)\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (match && only([])) {
    const [, kind, mint] = match;
    return kind === "pools"
      ? { cacheSeconds: 30, path: `/api/v3/onchain/networks/solana/tokens/${mint}/pools?include=base_token,quote_token,dex&page=1` }
      : { cacheSeconds: 60, path: `/api/v3/onchain/networks/solana/tokens/${mint}/info` };
  }
  return null;
}

function normalizeCoinGeckoKey(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  while (value.length >= 2 && "\"'`".includes(value[0]) && value.at(-1) === value[0]) {
    value = value.slice(1, -1).trim();
  }
  return /^[A-Za-z0-9][A-Za-z0-9._\-~]{7,}$/.test(value) ? value : null;
}

async function marketRead(request, env, ctx, url) {
  const route = marketRoute(url);
  if (!route) return reply({ error: "only the four Attic Solana market reads" }, 400);
  const key = normalizeCoinGeckoKey(env.COINGECKO_API_KEY);
  if (!key) return reply({ error: "market relay not configured" }, 503);
  if (await rateLimited(request, ctx, "market", MARKET_RATE_PER_MINUTE)) {
    return reply({ error: "slow down: market relay rate limit" }, 429);
  }
  // Cache key is the rebuilt upstream path only — never the secret.
  const cacheKey = new Request(`https://attic-market-cache.invalid${route.path}`);
  const cached = await caches.default.match(cacheKey);
  if (cached) return reply(await cached.text(), 200, { "x-attic-cache": "hit" });
  const upstream = await fetch(`https://pro-api.coingecko.com${route.path}`, {
    method: "GET",
    headers: { accept: "application/json", "x-cg-pro-api-key": key },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!upstream) return reply({ error: "CoinGecko unreachable" }, 502);
  // Error bodies are never relayed (they could echo request details).
  // 404 is an answer; 401/403/429 keep their status so the demo can fall
  // back honestly and stop asking this relay for the rest of the read.
  if ([401, 403, 404, 429].includes(upstream.status)) {
    return reply({ error: `CoinGecko answered HTTP ${upstream.status}` }, upstream.status);
  }
  if (!upstream.ok) return reply({ error: `CoinGecko answered HTTP ${upstream.status}` }, 502);
  const body = await upstream.text();
  if (body.length > MARKET_MAX_RESPONSE) return reply({ error: "market answer too large" }, 413);
  try { JSON.parse(body); } catch { return reply({ error: "CoinGecko answered with something that was not JSON" }, 502); }
  ctx.waitUntil(caches.default.put(cacheKey,
    new Response(body, { headers: { "content-type": "application/json", "cache-control": `max-age=${route.cacheSeconds}` } })));
  return reply(body, 200, { "x-attic-cache": "miss" });
}

export default {
  async fetch(request, env, ctx) {
    if (request.headers.get("origin") !== ORIGIN) return fail(403, "origin not allowed");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    if (url.pathname.startsWith("/market/")) {
      return request.method === "GET" ? marketRead(request, env, ctx, url) : fail(405, "GET only");
    }
    if (url.pathname !== "/") return fail(404, "not found");
    if (request.method !== "POST") return fail(405, "POST only");
    const upstreamUrl = normalizeUpstream(env.SOLANA_RPC_UPSTREAM);
    if (!upstreamUrl) return fail(503, "relay not configured");
    if (await rateLimited(request, ctx)) return fail(429, "slow down: 30 wallet calls a minute is plenty");
    const text = await request.text();
    if (text.length > MAX_BODY) return fail(413, "request too large");
    let call;
    try { call = JSON.parse(text); } catch { return fail(400, "not JSON"); }
    if (!validCall(call)) return fail(400, "only getBalance and getTokenAccountsByOwner for SPL/Token-2022");
    const upstream = await fetch(upstreamUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (!upstream) return fail(502, "upstream RPC unreachable");
    // Never relay an upstream error body: it can echo the keyed URL.
    if (upstream.status === 429) return fail(429, "upstream RPC rate limit; try again in a minute");
    if (!upstream.ok) return fail(502, `upstream RPC answered HTTP ${upstream.status}`);
    const body = await upstream.text();
    if (body.length > MAX_RESPONSE) return fail(413, "wallet too large for the public relay; use your own RPC");
    let answer;
    try { answer = JSON.parse(body); } catch { return fail(502, "upstream RPC answered with something that was not JSON"); }
    if (answer?.error) {
      const code = Number.isFinite(answer.error.code) ? answer.error.code : -32000;
      return reply({ jsonrpc: "2.0", id: 1, error: { code, message: scrub(answer.error.message, upstreamUrl) } });
    }
    if (!answer || !("result" in answer)) return fail(502, "upstream RPC gave an empty answer");
    return reply({ jsonrpc: "2.0", id: 1, result: answer.result });
  },
};
