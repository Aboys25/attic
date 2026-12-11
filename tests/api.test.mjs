import test from "node:test";
import assert from "node:assert/strict";
import { fetchLiveWallet, RPC_ENDPOINTS } from "../src/api.js";

const ADDRESS = "AEPXPKxWbKAspcK9XMwc2kiwDJnzCzaqL31NbSLtq5k1";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test("Token-2022 index exclusion becomes a labelled partial, never a whole wallet", async () => {
  const tried = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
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
