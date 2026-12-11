// Local tests for the Attic RPC relay. No network, no real secret:
// the upstream is a mock and the "key" below is a made-up test string.
// Run: node --test worker.test.mjs
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";

const ORIGIN = "https://aboys25.github.io";
const ADDR = "AEPXPKxWbKAspcK9XMwc2kiwDJnzCzaqL31NbSLtq5k1";
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const T22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const UPSTREAM = "https://upstream.invalid/?api-key=TESTKEYNOTREAL";
const env = { SOLANA_RPC_UPSTREAM: UPSTREAM };
const ctx = { waitUntil() {} };

let upstreamReply;
let upstreamCalls;
beforeEach(() => {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(k) { const v = store.get(k.url); return v ? new Response(v) : undefined; },
      async put(k, r) { store.set(k.url, await r.text()); },
    },
  };
  upstreamCalls = [];
  upstreamReply = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: 42 } }), { status: 200 });
  globalThis.fetch = async (url, init) => { upstreamCalls.push({ url, init }); return upstreamReply(); };
});

const call = (body, { origin = ORIGIN, method = "POST", e = env } = {}) =>
  worker.fetch(new Request("https://attic-rpc.kangmail.pp.ua/", {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" },
    body: method === "POST" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  }), e, ctx);
const rpc = (method, params) => ({ jsonrpc: "2.0", id: 1, method, params });

test("no Origin and wrong Origin are 403, upstream untouched", async () => {
  assert.equal((await call(rpc("getBalance", [ADDR]), { origin: null })).status, 403);
  assert.equal((await call(rpc("getBalance", [ADDR]), { origin: "https://evil.example" })).status, 403);
  assert.equal(upstreamCalls.length, 0);
});

test("OPTIONS is origin-pinned: 204 + CORS for Pages, 403 elsewhere", async () => {
  const ok = await call(null, { method: "OPTIONS" });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get("access-control-allow-origin"), ORIGIN);
  assert.equal((await call(null, { method: "OPTIONS", origin: "https://evil.example" })).status, 403);
});

test("GET is 405; missing secret is an honest 503", async () => {
  assert.equal((await call(null, { method: "GET" })).status, 405);
  const r = await call(rpc("getBalance", [ADDR]), { e: {} });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error.message, /not configured/);
});

test("the exact calls the Attic app sends pass through", async () => {
  for (const body of [
    rpc("getBalance", [ADDR]),
    rpc("getBalance", [ADDR, { commitment: "confirmed" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: SPL }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: T22 }, { encoding: "jsonParsed", commitment: "finalized" }]),
  ]) {
    const r = await call(body);
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.equal((await r.json()).result.value, 42);
  }
  // Rebuilt upstream body: only jsonrpc/id/method/params, id pinned.
  const sent = JSON.parse(upstreamCalls[0].init.body);
  assert.deepEqual(Object.keys(sent).sort(), ["id", "jsonrpc", "method", "params"]);
});

test("everything wider is refused before the upstream", async () => {
  const bad = [
    rpc("getProgramAccounts", [SPL]),
    rpc("sendTransaction", ["x"]),
    rpc("getBalance", [ADDR, { commitment: "confirmed", minContextSlot: 1 }]),
    rpc("getBalance", [ADDR, { commitment: "whenever" }]),
    rpc("getBalance", [ADDR, {}, {}]),
    rpc("getBalance", ["not an address!!"]),
    rpc("getBalance", []),
    rpc("getTokenAccountsByOwner", [ADDR, { mint: ADDR }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: SPL, mint: ADDR }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: ADDR }, { encoding: "jsonParsed" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: SPL }, { encoding: "base64" }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: SPL }, { encoding: "jsonParsed", dataSlice: { offset: 0, length: 8 } }]),
    rpc("getTokenAccountsByOwner", [ADDR, { programId: SPL }]),
    [rpc("getBalance", [ADDR])], // batch
    { jsonrpc: "1.0", id: 1, method: "getBalance", params: [ADDR] },
  ];
  for (const body of bad) assert.equal((await call(body)).status, 400, JSON.stringify(body));
  assert.equal((await call("{not json")).status, 400);
  assert.equal((await call("x".repeat(3000))).status, 413);
  assert.equal(upstreamCalls.length, 0);
});

test("upstream failures never echo the secret URL or key", async () => {
  upstreamReply = () => new Response(`denied for ${UPSTREAM}`, { status: 401 });
  let r = await call(rpc("getBalance", [ADDR]));
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /TESTKEYNOTREAL|upstream\.invalid/);

  upstreamReply = () => new Response("<html>gateway</html>", { status: 200 });
  r = await call(rpc("getBalance", [ADDR]));
  assert.equal(r.status, 502);

  upstreamReply = () => new Response(JSON.stringify({
    jsonrpc: "2.0", id: 1,
    error: { code: -32010, message: `excluded; see ${UPSTREAM}`, data: { url: UPSTREAM } },
  }), { status: 200 });
  r = await call(rpc("getBalance", [ADDR]));
  const body = await r.json();
  assert.equal(body.error.code, -32010); // the app still sees the real code
  assert.doesNotMatch(JSON.stringify(body), /TESTKEYNOTREAL/);
  assert.equal(body.error.data, undefined);

  upstreamReply = () => new Response("slow down", { status: 429 });
  assert.equal((await call(rpc("getBalance", [ADDR]))).status, 429);

  globalThis.fetch = async () => { throw new Error(`connect ${UPSTREAM}`); };
  r = await call(rpc("getBalance", [ADDR]));
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /TESTKEYNOTREAL/);
});

test("oversized wallet gets 413, empty answer gets 502", async () => {
  upstreamReply = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "x".repeat(5 * 1024 * 1024) }), { status: 200 });
  assert.equal((await call(rpc("getBalance", [ADDR]))).status, 413);
  upstreamReply = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1 }), { status: 200 });
  assert.equal((await call(rpc("getBalance", [ADDR]))).status, 502);
});

test("per-IP soft rate limit trips after 30 calls a minute", async () => {
  let last;
  for (let i = 0; i < 31; i++) last = await call(rpc("getBalance", [ADDR]));
  assert.equal(last.status, 429);
});

test("secret shapes a human pastes are normalized, garbage is 503", async () => {
  const KEY = "00000000-1111-2222-3333-444444444444";
  const FULL = `https://mainnet.helius-rpc.com/?api-key=${KEY}`;
  const shapes = [
    [FULL, FULL],                                            // full URL, as-is
    [KEY, FULL],                                             // bare API key
    [`  "${FULL}"  `, FULL],                                // spaces + wrapping quotes
    [`\n '${KEY}' \n`, FULL],                               // quotes around a bare key
    [`mainnet.helius-rpc.com/?api-key=${KEY}`, FULL],        // no scheme
    [`mainnet.global.z2.helius-rpc.com/?api-key=${KEY}`,
     `https://mainnet.global.z2.helius-rpc.com/?api-key=${KEY}`], // other Helius host
  ];
  for (const [secret, expected] of shapes) {
    upstreamCalls = [];
    const r = await call(rpc("getBalance", [ADDR]), { e: { SOLANA_RPC_UPSTREAM: secret } });
    assert.equal(r.status, 200, JSON.stringify(secret.slice(0, 24)));
    assert.equal(upstreamCalls.length, 1);
    assert.equal(upstreamCalls[0].url, expected);
  }
  for (const garbage of [
    "not a url at all!!", "http://mainnet.helius-rpc.com/?api-key=x",
    "example.com/some/path", "https://", "", "   ", "?api-key=orphan", "a/b",
  ]) {
    upstreamCalls = [];
    const r = await call(rpc("getBalance", [ADDR]), { e: { SOLANA_RPC_UPSTREAM: garbage } });
    assert.equal(r.status, 503, JSON.stringify(garbage));
    assert.equal(upstreamCalls.length, 0);
    assert.doesNotMatch(await r.text(), /orphan|example/);
  }
  // A bare key echoed alone by an upstream error is still scrubbed.
  upstreamReply = () => new Response(JSON.stringify({
    jsonrpc: "2.0", id: 1, error: { code: -32000, message: `bad key ${KEY} rejected` },
  }), { status: 200 });
  const r = await call(rpc("getBalance", [ADDR]), { e: { SOLANA_RPC_UPSTREAM: KEY } });
  assert.doesNotMatch(await r.text(), new RegExp(KEY));
});

const MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const market = (path, { origin = ORIGIN, method = "GET", e = { COINGECKO_API_KEY: "CG-TESTKEYNOTREAL" } } = {}) =>
  worker.fetch(new Request(`https://attic-rpc.kangmail.pp.ua${path}`, {
    method, headers: { ...(origin ? { origin } : {}), "cf-connecting-ip": "203.0.113.9" },
  }), e, ctx);

test("market relay: no secret is 503, origin pinned, exact routes rebuilt upstream", async () => {
  assert.equal((await market("/market/simple-price", { e: {} })).status, 503);
  assert.equal((await market("/market/simple-price", { origin: "https://evil.example" })).status, 403);
  upstreamReply = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  for (const [path, needle] of [
    ["/market/simple-price", "/api/v3/simple/price?ids=usd-coin,solana"],
    [`/market/tokens-multi?mints=${MINT},${ADDR}`, `/onchain/networks/solana/tokens/multi/${MINT},${ADDR}?include=top_pools`],
    [`/market/token-pools/${MINT}`, `/tokens/${MINT}/pools?include=base_token,quote_token,dex&page=1`],
    [`/market/token-info/${MINT}`, `/tokens/${MINT}/info`],
  ]) {
    const r = await market(path);
    assert.equal(r.status, 200, path);
    assert.ok(upstreamCalls.at(-1).url.startsWith("https://pro-api.coingecko.com/"));
    assert.ok(upstreamCalls.at(-1).url.includes(needle), upstreamCalls.at(-1).url);
    assert.equal(upstreamCalls.at(-1).init.headers["x-cg-pro-api-key"], "CG-TESTKEYNOTREAL");
    assert.doesNotMatch(await r.clone().text(), /TESTKEYNOTREAL/);
  }
  const before = upstreamCalls.length;
  const cached = await market(`/market/token-info/${MINT}`);
  assert.equal(cached.headers.get("x-attic-cache"), "hit");
  assert.equal(upstreamCalls.length, before); // short cache, no second quota call
});

test("market relay refuses free paths, other networks, extra params and bad mints", async () => {
  for (const path of [
    "/market/simple-price?ids=bitcoin",
    "/market/tokens-multi?mints=" + MINT + "&include=everything",
    "/market/tokens-multi?mints=not-a-mint!!",
    "/market/tokens-multi?mints=" + Array(51).fill(MINT).map((m,i)=>m.slice(0,43)+"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[i]).join(","),
    `/market/token-info/${MINT}?x=1`,
    "/market/onchain/networks/eth/tokens/" + MINT + "/info",
    "/market/coins/bitcoin", "/market/../simple-price", "/anything",
  ]) {
    const r = await market(path);
    assert.ok([400,404].includes(r.status), `${path} -> ${r.status}`);
  }
  assert.equal((await market("/market/simple-price", { method: "POST" })).status, 405);
  assert.equal(upstreamCalls.length, 0);
});

test("market upstream statuses stay honest and error bodies/keys never leak", async () => {
  for (const [up, want] of [[401,401],[403,403],[404,404],[429,429],[500,502]]) {
    upstreamReply = () => new Response("denied CG-TESTKEYNOTREAL pro-api.coingecko.com/secret", { status: up });
    const r = await market(`/market/token-pools/${up === 401 ? MINT : ADDR}`);
    assert.equal(r.status, want);
    assert.doesNotMatch(await r.text(), /TESTKEYNOTREAL|secret/);
    // different route each time would be cleaner, but errors are not cached
  }
  globalThis.fetch = async () => { throw new Error("CG-TESTKEYNOTREAL"); };
  const r = await market("/market/simple-price");
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /TESTKEYNOTREAL/);
});
