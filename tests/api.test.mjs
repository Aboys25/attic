import test, { beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import { _setMarketPacingMsForTests, fetchLiveWallet, LIMITS, RPC_ENDPOINTS } from "../src/api.js";
_setMarketPacingMsForTests(0);

// Node >= 26 ships a real global sessionStorage, so the Attic session cache
// survives across tests in one process and makes the suite order-dependent
// (a cached market answer from an earlier test skips the calls a later test
// asserts on). Clear it before every test so each read starts uncached,
// exactly like a fresh browser tab. On runtimes without sessionStorage this
// is a no-op.
function clearAtticSessionCache() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key.startsWith("attic:")) sessionStorage.removeItem(key);
    }
  } catch {
    /* no sessionStorage: fine */
  }
}
import { summarizeWallet } from "../src/core.js";


const ADDRESS = "AEPXPKxWbKAspcK9XMwc2kiwDJnzCzaqL31NbSLtq5k1";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Sequential on purpose: these tests swap globalThis.fetch.
describe("live RPC order", { concurrency: false }, () => {
beforeEach(() => clearAtticSessionCache());
test("Token-2022 index exclusion becomes a labelled partial, never a whole wallet", async () => {
  const tried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/market/")) return jsonResponse({ error: "market relay not configured" }, 503);
    if (u.includes("api.coingecko.com")) return jsonResponse({}, 503);
    const body = JSON.parse(init.body);
    tried.push(`${u} ${body.method}`);
    if (!u.includes("pocket.network")) return jsonResponse({ error: "blocked" }, 403);
    if (body.method === "getBalance") {
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: 4132674437 } });
    }
    if (body.params[1].programId === TOKEN_2022) {
      return jsonResponse({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32010, message: "excluded from account secondary indexes; this RPC method unavailable for key" },
      });
    }
    return jsonResponse({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: [] } });
  };
  try {
    const result = await fetchLiveWallet(ADDRESS);
    assert.equal(result.ok, true);
    assert.equal(result.partial, true);
    assert.ok(result.wallet.notes.some((n) => n.includes("Token-2022 accounts were NOT read")));
    assert.equal(result.wallet.accounts.token2022, 0);
    // The partial candidate must not short-circuit the search for a full read.
    for (const endpoint of RPC_ENDPOINTS) {
      assert.ok(tried.some((t) => t.startsWith(endpoint.url)), `${endpoint.label} was tried`);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

function fullWalletFetch({ serve, tried }) {
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/market/")) return jsonResponse({ error: "market relay not configured" }, 503);
    if (u.includes("api.coingecko.com")) return jsonResponse({}, 503);
    const body = JSON.parse(init.body);
    tried.push(`${u} ${body.method}`);
    if (!serve(u)) return jsonResponse({ error: "refused" }, 403);
    if (body.method === "getBalance") {
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: 4132674437 } });
    }
    return jsonResponse({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: [] } });
  };
}

test("the Attic relay is the default first endpoint and a full read stops there", async () => {
  assert.equal(RPC_ENDPOINTS[0].label, "Attic relay (Helius)");
  assert.equal(RPC_ENDPOINTS[0].url, "https://attic-rpc.kangmail.pp.ua/");
  // Pruned on evidence: unreachable from a clean browser twice.
  assert.ok(!RPC_ENDPOINTS.some((e) => /vibestation|onfinality/i.test(e.url)));
  const tried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = fullWalletFetch({ serve: (u) => u.includes("attic-rpc.kangmail.pp.ua"), tried });
  try {
    const result = await fetchLiveWallet(ADDRESS);
    assert.equal(result.ok, true);
    assert.equal(result.partial, false);
    assert.ok(result.wallet.sources.some((x) => x.includes("Attic relay (Helius)")));
    assert.ok(tried.every((t) => t.startsWith("https://attic-rpc.kangmail.pp.ua/")));
    assert.equal(tried.length, 3); // balance + SPL + Token-2022, nothing else
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a refused relay falls through to public endpoints; your own RPC goes before both", async () => {
  const realFetch = globalThis.fetch;
  try {
    const tried = [];
    globalThis.fetch = fullWalletFetch({ serve: (u) => u.includes("pocket.network"), tried });
    const fell = await fetchLiveWallet(ADDRESS);
    assert.equal(fell.ok, true);
    assert.ok(tried[0].startsWith("https://attic-rpc.kangmail.pp.ua/"));
    assert.ok(fell.wallet.sources.some((x) => x.includes("Pocket Network public")));

    const triedOwn = [];
    globalThis.fetch = fullWalletFetch({ serve: (u) => u.includes("rpc.example.invalid"), tried: triedOwn });
    const own = await fetchLiveWallet(ADDRESS, { rpcUrl: "https://rpc.example.invalid/key" });
    assert.equal(own.ok, true);
    assert.ok(triedOwn.every((t) => t.startsWith("https://rpc.example.invalid/")));
    // The visitor's URL (which may carry their key) is never printed back.
    assert.ok(!JSON.stringify(own.wallet).includes("rpc.example.invalid"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a holder check that fails twice holds the token out; fake USDC spends no check", async () => {
  const QUIET = "93HkTBvMHt7V9H7k4NC4DTGNWM9EpByjAoE7wwoCQJCc";
  const FAKE = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const account = (mint) => ({
    account: { lamports: 2039280, data: { parsed: { info: {
      mint, tokenAmount: { amount: "1000000000", decimals: 6 },
    } } } },
  });
  const infoCalls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/market/")) return jsonResponse({ error: "not configured" }, 503);
    if (u.includes("api.coingecko.com")) {
      return jsonResponse({ solana: { usd: 100, last_updated_at: 1765000000 },
        "usd-coin": { usd: 1, idr: 16000, last_updated_at: 1765000000 } });
    }
    if (u.includes("/tokens/multi/")) {
      const rec = (mint, name, symbol) => ({
        id: `solana_${mint}`, type: "token",
        attributes: { address: mint, name, symbol, price_usd: "0.5",
          total_reserve_in_usd: "50000", volume_usd: { h24: "0" } },
        relationships: { top_pools: { data: [] } },
      });
      return jsonResponse({ data: [rec(QUIET, "Quiet Token", "QUIET"), rec(FAKE, "USD Coin", "USDC")], included: [] });
    }
    if (u.includes("/info")) { infoCalls.push(u); return jsonResponse({}, 503); }
    const body = JSON.parse(init.body);
    if (body.method === "getBalance") {
      return jsonResponse({ jsonrpc: "2.0", id: 1, result: { value: 1000000000 } });
    }
    const spl = body.params[1].programId !== TOKEN_2022;
    return jsonResponse({ jsonrpc: "2.0", id: 1,
      result: { value: spl ? [account(QUIET), account(FAKE)] : [] } });
  };
  try {
    const result = await fetchLiveWallet(ADDRESS);
    assert.equal(result.ok, true);
    assert.equal(result.partial, true); // money held out is a partial read
    // One check, retried once, for the material unknown — and none at all
    // for the borrowed famous name, which is a Trap on sight.
    assert.equal(infoCalls.length, 2);
    assert.ok(infoCalls.every((u) => u.includes(QUIET)));
    const quiet = result.wallet.tokens.find((t) => t.mint === QUIET);
    assert.equal(quiet.info_status, "failed");
    const s = summarizeWallet(result.wallet);
    assert.equal(s.counts.Unchecked, 1);
    assert.equal(s.counts.Trap, 1);
    assert.equal(s.token_estimate_usd, 0);
    assert.equal(s.careful_total_usd, 100); // native SOL alone, nothing inflated
    assert.ok(result.wallet.notes.some((n) => n.includes("held out as Unchecked") && n.includes("HTTP 503 x1")));
  } finally {
    globalThis.fetch = realFetch;
  }
});

function unpricedWalletFetch({ poolStatus = 404, marketStarts = [] } = {}) {
  const mints = ["93HkTBvMHt7V9H7k4NC4DTGNWM9EpByjAoE7wwoCQJCc", "En8ZhuoLVwqdFaffVuyre7RT4M8egnExhZ5ZEDr2pump"];
  const account = (mint) => ({ account: { lamports: 2039280, data: { parsed: { info: {
    mint, tokenAmount: { amount: "1000000", decimals: 6 } } } } } });
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/market/")) return jsonResponse({ error: "not configured" }, 503);
    if (u.includes("api.coingecko.com")) return jsonResponse({ solana: { usd: 100 }, "usd-coin": { usd: 1, idr: 16000 } });
    if (u.includes("api.geckoterminal.com")) {
      marketStarts.push({ at: Date.now(), url: u });
      if (u.includes("/tokens/multi/")) return jsonResponse({ data: mints.map((mint) => ({
        id: `solana_${mint}`, type: "token",
        attributes: { address: mint, name: "Quiet", symbol: "Q", price_usd: null, total_reserve_in_usd: "5000" },
        relationships: { top_pools: { data: [] } } })), included: [] });
      return jsonResponse({}, poolStatus);
    }
    const body = JSON.parse(init.body);
    if (body.method === "getBalance") return jsonResponse({ jsonrpc: "2.0", id: 1, result: { value: 1000000000 } });
    return jsonResponse({ jsonrpc: "2.0", id: 1, result: { value:
      body.params[1].programId === TOKEN_2022 ? [] : mints.map(account) } });
  };
}

test("keyless market calls are sequential and paced below the published rate", async () => {
  assert.equal(LIMITS.marketConcurrency, 1);
  assert.ok(LIMITS.politeDelayMs >= 12000); // ~5/minute published, shipped at 13s
  const realFetch = globalThis.fetch; const starts = [];
  globalThis.fetch = unpricedWalletFetch({ marketStarts: starts });
  _setMarketPacingMsForTests(50);
  try {
    const result = await fetchLiveWallet(ADDRESS);
    assert.equal(result.ok, true);
    assert.equal(starts.length, 3); // multi + two direct pool checks, 404s not retried
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i].at - starts[0].at >= i * 40, `paced start-to-start: ${starts.map(x=>x.at-starts[0].at)}`);
  } finally { globalThis.fetch = realFetch; _setMarketPacingMsForTests(0); }
});

test("a 429 stops market enrichment with no retry and says so", async () => {
  const realFetch = globalThis.fetch; const starts = [];
  globalThis.fetch = unpricedWalletFetch({ poolStatus: 429, marketStarts: starts });
  try {
    const result = await fetchLiveWallet(ADDRESS);
    assert.equal(result.ok, true); assert.equal(result.partial, true);
    assert.equal(starts.length, 2); // multi + first pool; no retry, no next token
    assert.ok(result.wallet.notes.some((n) => n.includes("HTTP 429, no retry")));
  } finally { globalThis.fetch = realFetch; }
});

test("keyed market relay serves the read; a dead relay falls back keyless exactly once", async () => {
  const realFetch = globalThis.fetch;
  const mint = "93HkTBvMHt7V9H7k4NC4DTGNWM9EpByjAoE7wwoCQJCc";
  const make = (relayStatus, seen) => async (url, init = {}) => {
    const u = String(url); seen.push(u);
    if (u.includes("/market/")) {
      if (relayStatus !== 200) return jsonResponse({ error: "no" }, relayStatus);
      if (u.includes("simple-price")) return jsonResponse({ solana: { usd: 100 }, "usd-coin": { usd: 1, idr: 16000 } });
      if (u.includes("tokens-multi")) return jsonResponse({ data: [{ id: `solana_${mint}`, type: "token",
        attributes: { address: mint, name: "Quiet", symbol: "Q", price_usd: "0.5", total_reserve_in_usd: "50000", volume_usd: { h24: "10" } },
        relationships: { top_pools: { data: [] } } }], included: [] });
      if (u.includes("token-info")) return jsonResponse({ data: { attributes: { gt_score: 80, is_honeypot: "no",
        holders: { count: 500, distribution_percentage: { top_10: "20" } } } } });
      return jsonResponse({}, 404);
    }
    if (u.includes("api.coingecko.com")) return jsonResponse({ solana: { usd: 100 }, "usd-coin": { usd: 1, idr: 16000 } });
    if (u.includes("api.geckoterminal.com")) {
      if (u.includes("/tokens/multi/")) return jsonResponse({ data: [], included: [] });
      return jsonResponse({}, 404);
    }
    const body = JSON.parse(init.body);
    if (body.method === "getBalance") return jsonResponse({ jsonrpc: "2.0", id: 1, result: { value: 1000000000 } });
    return jsonResponse({ jsonrpc: "2.0", id: 1, result: { value: body.params[1].programId === TOKEN_2022 ? [] :
      [{ account: { lamports: 2039280, data: { parsed: { info: { mint, tokenAmount: { amount: "1000000000", decimals: 6 } } } } } }] } });
  };
  try {
    const seen = []; globalThis.fetch = make(200, seen);
    const fast = await fetchLiveWallet(ADDRESS);
    assert.equal(fast.ok, true);
    assert.ok(fast.wallet.sources.some((x) => x.includes("CoinGecko Pro") && x.includes("Attic relay")));
    assert.ok(!seen.some((u) => u.includes("api.geckoterminal.com") || u.includes("api.coingecko.com")));
    assert.equal(fast.wallet.tokens[0].info_status, "checked");
    for (const status of [503, 401, 429]) {
      clearAtticSessionCache(); // Node >=26 keeps the session cache; a fresh tab would not
      const urls = []; globalThis.fetch = make(status, urls);
      const slow = await fetchLiveWallet(ADDRESS);
      assert.equal(slow.ok, true, `relay ${status}`);
      assert.equal(urls.filter((u) => u.includes("/market/")).length, 1); // disabled, no storm
      assert.ok(urls.some((u) => u.includes("api.geckoterminal.com")));
      assert.ok(slow.wallet.notes.some((n) => n.includes("fell back to keyless")));
    }
  } finally { globalThis.fetch = realFetch; }
});
});
