import test from "node:test";
import assert from "node:assert/strict";
import {
  CANONICAL_MINTS,
  adaptWallet,
  classifyToken,
  cpmmEstimate,
  displayName,
  displaySymbol,
  formatIdr,
  formatUsd,
  isOffensiveText,
  normalizePool,
  poolPriceForMint,
  poolSideForMint,
  sanitizeText,
  shortAddress,
  summarizeWallet,
} from "../src/core.js";

const MINT = "93HkTBvMHt7V9H7k4NC4DTGNWM9EpByjAoE7wwoCQJCc";
const OTHER = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

// A pool record in GeckoTerminal JSON:API shape.
function poolRecord({ base, quote, basePrice, quotePrice, reserve = "41102.4173" }) {
  return {
    id: "solana_6xnLrRAMzxnE7XxK9szEHFQV8UQfHi7fPuGcccwsFXQf",
    type: "pool",
    attributes: {
      address: "6xnLrRAMzxnE7XxK9szEHFQV8UQfHi7fPuGcccwsFXQf",
      name: "SLERF / TWTR",
      reserve_in_usd: reserve,
      base_token_price_usd: basePrice,
      quote_token_price_usd: quotePrice,
      volume_usd: { h24: "0.0" },
      transactions: { h24: { buys: 0, sells: 0, buyers: 0, sellers: 0 } },
      pool_created_at: "2024-03-24T13:54:00Z",
    },
    relationships: {
      base_token: { data: { id: `solana_${base}`, type: "token" } },
      quote_token: { data: { id: `solana_${quote}`, type: "token" } },
      dex: { data: { id: "meteora", type: "dex" } },
    },
  };
}

function token(overrides = {}) {
  return {
    mint: MINT,
    amount_raw: "1000000000",
    decimals: 6,
    amount: 1000,
    account_count: 1,
    programs: ["spl"],
    name: "Quiet Token",
    symbol: "QUIET",
    coingecko_coin_id: null,
    price_usd: 0.5,
    wallet_visible_price_usd: 0.5,
    price_source: "geckoterminal",
    total_reserve_usd: 50000,
    volume_h24_usd: 1200,
    pool: {
      address: "PoolAddr1111111111111111111111111111111111",
      name: "QUIET / SOL",
      dex: "raydium",
      reserve_usd: 50000,
      volume_h24_usd: 1200,
      buys_h24: 12,
      sells_h24: 9,
      unique_traders_h24: null,
      side: "base",
      price_usd: 0.5,
      created_at: "2024-01-01T00:00:00Z",
    },
    info: {
      gt_score: 55,
      is_honeypot: "unknown",
      is_nsfw: false,
      mint_authority: null,
      freeze_authority: null,
      holders_count: 4000,
      top10_percentage: 40,
      developer_holding_percentage: null,
      gt_verified: false,
    },
    ...overrides,
  };
}

test("quote-side pool: the SLERF/TWTR trap does not mint a fortune", () => {
  // Held token is the QUOTE side at $0.000365; the base side is $0.42.
  // Reading the base price would turn ~$340 into ~$390,000.
  const record = poolRecord({
    base: OTHER,
    quote: MINT,
    basePrice: "0.42",
    quotePrice: "0.000365193994374306",
  });
  assert.equal(poolSideForMint(record, MINT), "quote");
  const price = poolPriceForMint(record, MINT);
  assert.ok(Math.abs(price - 0.000365193994374306) < 1e-15);
  assert.ok(price * 930713.848617031 < 400, "gross stays in the hundreds");
  const pool = normalizePool(record, MINT);
  assert.equal(pool.side, "quote");
  assert.equal(pool.dex, "meteora");
  assert.equal(pool.reserve_usd, 41102.4173);
  assert.equal(pool.buys_h24, 0);
});

test("base-side pool uses the base price", () => {
  const record = poolRecord({ base: MINT, quote: OTHER, basePrice: "1.25", quotePrice: "57.3" });
  assert.equal(poolSideForMint(record, MINT), "base");
  assert.equal(poolPriceForMint(record, MINT), 1.25);
});

test("a pool that contains neither side prices nothing", () => {
  const record = poolRecord({ base: OTHER, quote: CANONICAL_MINTS.SOL, basePrice: "1", quotePrice: "57" });
  assert.equal(poolSideForMint(record, MINT), null);
  assert.equal(poolPriceForMint(record, MINT), null);
  assert.equal(normalizePool(record, MINT), null);
});

test("pool display name is never trusted for the side", () => {
  const record = poolRecord({ base: OTHER, quote: MINT, basePrice: "9", quotePrice: "0.01" });
  record.attributes.name = "QUIET / SOL — definitely the base token";
  assert.equal(poolPriceForMint(record, MINT), 0.01);
});

test("fake USDC is a Trap however good the pool looks", () => {
  const fake = token({ name: "USD Coin", symbol: "USDC", amount: 50000, price_usd: 1 });
  const c = classifyToken(fake);
  assert.equal(c.verdict, "Trap");
  assert.equal(c.confidence, "high");
  assert.match(c.reasons[0], /mint/i);
});

test("symbol-only and name-only impersonation both count", () => {
  assert.equal(classifyToken(token({ name: "Free money", symbol: "wSOL" })).verdict, "Trap");
  assert.equal(classifyToken(token({ name: "Tether USD rewards", symbol: "FREE" })).verdict, "Trap");
  // Ordinary words that merely contain the letters are left alone.
  assert.notEqual(classifyToken(token({ name: "Tethered Kite Club", symbol: "KITE" })).verdict, "Trap");
  assert.notEqual(classifyToken(token({ name: "Solar Cat", symbol: "SOLCAT" })).verdict, "Trap");
});

test("canonical USDC with freeze and mint authority is Treasure at full gross", () => {
  const usdc = token({
    mint: CANONICAL_MINTS.USDC,
    name: "USD Coin",
    symbol: "USDC",
    amount: 2152.548862,
    price_usd: 1.0015141157,
    wallet_visible_price_usd: 1.0015141157,
    // A brand-new "top pool" with an absurd reserve must not drive the math.
    pool: { ...token().pool, reserve_usd: 1810927343.883, side: "quote", price_usd: 1.0015141157 },
    info: { ...token().info, mint_authority: "yes", freeze_authority: "yes", gt_score: 79.2, top10_percentage: 40.9 },
  });
  const c = classifyToken(usdc);
  assert.equal(c.verdict, "Treasure");
  assert.equal(c.confidence, "high");
  assert.equal(c.estimate_usd, c.gross_usd, "canonical estimate is gross, no invented slippage");
  assert.ok(c.warnings.some((w) => /freeze/i.test(w)));
});

test("JARVIS-shaped token: hidden, concentrated, silent — do not count it", () => {
  const jarvis = token({
    mint: "En8ZhuoLVwqdFaffVuyre7RT4M8egnExhZ5ZEDr2pump",
    name: "JARVIS",
    symbol: "JARVIS",
    amount: 51095238.095239,
    price_usd: 0.00000453624661,
    wallet_visible_price_usd: null,
    price_source: "pool-spot",
    total_reserve_usd: 3397.76,
    volume_h24_usd: 0,
    pool: {
      ...token().pool, dex: "pump-fun", reserve_usd: 3559.2587,
      volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, price_usd: 0.00000453624661,
    },
    info: {
      ...token().info, gt_score: 0, top10_percentage: 99.9946,
      holders_count: 10, mint_authority: "no", freeze_authority: "no",
    },
  });
  const c = classifyToken(jarvis);
  assert.equal(c.verdict, "Trap");
  assert.equal(c.hidden, true);
  assert.match(c.reasons[0], /Do not count this yet/);
  assert.doesNotMatch(c.reasons[0], /is a scam/i);
});

test("concentration alone never convicts: bonding curves hold supply too", () => {
  const curve = token({
    info: { ...token().info, top10_percentage: 96.5, holders_count: 800, gt_score: 48 },
  });
  const c = classifyToken(curve);
  assert.notEqual(c.verdict, "Trap");
  assert.ok(c.warnings.some((w) => /bonding-curve/i.test(w)));
});

test("TWTR-shaped deep hidden token is low-confidence Treasure with loud warnings", () => {
  const twtr = token({
    amount: 930713.848617031,
    price_usd: 0.000365193994374306,
    wallet_visible_price_usd: null,
    price_source: "pool-spot",
    total_reserve_usd: 30504.29,
    volume_h24_usd: 0,
    pool: {
      ...token().pool, dex: "meteora", reserve_usd: 41102.4173, side: "quote",
      volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, price_usd: 0.000365193994374306,
    },
    info: { ...token().info, gt_score: 47.01, top10_percentage: 83.1925, holders_count: 3739 },
  });
  const c = classifyToken(twtr);
  assert.equal(c.verdict, "Treasure");
  assert.equal(c.confidence, "low");
  assert.equal(c.hidden, true);
  assert.ok(c.gross_usd > 330 && c.gross_usd < 350);
  assert.ok(c.estimate_usd < c.gross_usd && c.estimate_usd > 300);
  assert.ok(c.warnings.some((w) => /Nobody traded/i.test(w)));
  assert.ok(c.reasons.some((r) => /Hidden/.test(r)));
});

test("active visible token is Treasure; crumbs and shallow pools are Dust", () => {
  assert.equal(classifyToken(token()).verdict, "Treasure");
  assert.equal(classifyToken(token({ amount: 1, price_usd: 0.4 })).verdict, "Dust");
  const shallow = token({
    amount: 10000, price_usd: 1,
    pool: { ...token().pool, reserve_usd: 600, price_usd: 1 },
    total_reserve_usd: 600,
  });
  const c = classifyToken(shallow);
  assert.equal(c.verdict, "Dust");
  assert.ok(c.estimate_usd < 300, "CPMM refuses the $10,000 spot fantasy");
});

test("quiet modest pool is Dust, not Treasure", () => {
  const quiet = token({
    amount: 1000, price_usd: 0.2,
    pool: { ...token().pool, reserve_usd: 4000, buys_h24: 0, sells_h24: 0, volume_h24_usd: 0, price_usd: 0.2 },
    volume_h24_usd: 0,
  });
  assert.equal(classifyToken(quiet).verdict, "Dust");
});

test("Ghost: no price, and price without a market", () => {
  const noPrice = token({ price_usd: null, wallet_visible_price_usd: null, price_source: null, pool: null, info: null, total_reserve_usd: null });
  assert.equal(classifyToken(noPrice).verdict, "Ghost");
  const rumour = token({ pool: null, total_reserve_usd: null });
  assert.equal(classifyToken(rumour).verdict, "Ghost");
});

test("honeypot flag is a Trap", () => {
  const c = classifyToken(token({ info: { ...token().info, is_honeypot: "yes" } }));
  assert.equal(c.verdict, "Trap");
  assert.equal(c.confidence, "high");
});

test("CPMM estimate: formula, limits, invalid input", () => {
  // G=100 into R=1000: depth 500, 500*100/600 = 83.33…
  assert.ok(Math.abs(cpmmEstimate(100, 1000) - 50000 / 600) < 1e-9);
  assert.ok(cpmmEstimate(1, 1e9) > 0.999999, "tiny sale into an ocean barely moves");
  assert.ok(cpmmEstimate(1e9, 1000) < 500, "you can never take more than the money side");
  for (const [g, r] of [[0, 100], [100, 0], [-5, 100], [null, 100], [100, undefined], ["x", 100], [Infinity, 100]]) {
    assert.equal(cpmmEstimate(g, r), null);
  }
});

test("offensive, bidi and control-character names never reach the page", () => {
  assert.equal(displayName({ name: "FuckYou Coin" }), "Hidden spam name");
  assert.equal(displayName({ name: "f.u.c.k token" }), "Hidden spam name");
  assert.equal(displayName({ name: "Kontol Koin" }), "Hidden spam name");
  assert.equal(displayName({ name: "Nice Cat", info: { is_nsfw: true } }), "Hidden spam name");
  assert.equal(displaySymbol({ symbol: "PORN" }), "•••");
  // Bidi override + zero-width + controls are stripped, not rendered.
  const sneaky = "USD\u202E Coin\u200B\u0007 rewards\u2066";
  assert.equal(sanitizeText(sneaky), "USD Coin rewards");
  assert.equal(sanitizeText("a\u0000b\u009Fc\uFEFFd"), "abcd");
  assert.equal(sanitizeText("  many\n\n spaces\t here "), "many spaces here");
  assert.ok(sanitizeText("x".repeat(300), 40).length <= 40);
});

test("the filter does not censor ordinary words", () => {
  for (const name of ["Classic Assassin", "Scunthorpe United", "Dickens Coin", "Cocktail Hour", "Shitake Mushroom", "Analyst Token", "Cumberland"]) {
    assert.equal(isOffensiveText(name), false, name);
    assert.equal(displayName({ name }), name);
  }
});

test("summary excludes Trap from wealth and keeps SOL and rent separate", () => {
  const wallet = {
    address: "AEPXPKxWbKAspcK9XMwc2kiwDJnzCzaqL31NbSLtq5k1",
    sol: { lamports: 4132674437, amount: 4.132674437, price_usd: 57.33, idr_per_usd: 18400 },
    accounts: { total: 40, nonzero: 16, empty: 24, empty_rent_lamports: 49012320, spl: 33, token2022: 7, truncated: false, classified: 4 },
    tokens: [
      token(), // Treasure, $500 gross
      token({ mint: OTHER, name: "USD Coin", symbol: "USDC", amount: 999999, price_usd: 1 }), // Trap
      token({ mint: "DustMint11111111111111111111111111111111111", amount: 1, price_usd: 0.4 }), // Dust
      token({ mint: "GhostMint1111111111111111111111111111111111", price_usd: null, wallet_visible_price_usd: null, price_source: null, pool: null, info: null, total_reserve_usd: null }),
    ],
  };
  const s = summarizeWallet(wallet);
  assert.deepEqual(s.counts, { Treasure: 1, Dust: 1, Trap: 1, Unchecked: 0, Ghost: 1 });
  assert.ok(s.trap_gross_usd > 900000, "trap gross is reported…");
  assert.ok(s.careful_total_usd < 1000, "…and never added");
  assert.ok(Math.abs(s.native_sol_usd - 4.132674437 * 57.33) < 1e-9);
  assert.ok(
    Math.abs(s.careful_total_usd - (s.native_sol_usd + s.treasure_estimate_usd + s.dust_estimate_usd)) < 1e-9,
  );
  assert.equal(s.rent.accounts, 24);
  assert.ok(Math.abs(s.rent.sol - 0.04901232) < 1e-12);
  assert.ok(Math.abs(s.rent.usd - 0.04901232 * 57.33) < 1e-9);
  assert.ok(Math.abs(s.careful_total_idr - s.careful_total_usd * 18400) < 1e-6);
});

test("hidden totals count Treasure and Dust only, never a hidden Trap", () => {
  const hiddenPool = { ...token().pool, price_usd: 0.5 };
  const wallet = {
    sol: { amount: 0, price_usd: 57.33, idr_per_usd: null },
    accounts: { empty: 0, empty_rent_lamports: 0 },
    tokens: [
      token({ wallet_visible_price_usd: null, price_source: "pool-spot", pool: hiddenPool }),
      token({
        mint: OTHER, name: "USD Coin", symbol: "USDC", amount: 5000, price_usd: 1,
        wallet_visible_price_usd: null, price_source: "pool-spot",
        pool: { ...hiddenPool, price_usd: 1 },
      }),
    ],
  };
  const s = summarizeWallet(wallet);
  assert.equal(s.hidden_count, 1);
  assert.equal(s.hidden_gross_usd, 500);
  assert.equal(s.careful_total_idr, null, "no rate, no invented rupiah");
});

test("missing SOL price does not fake a careful total", () => {
  const s = summarizeWallet({
    sol: { amount: 2, price_usd: null, idr_per_usd: null },
    accounts: { empty: 3, empty_rent_lamports: 6000000 },
    tokens: [token()],
  });
  assert.equal(s.native_sol_usd, null);
  assert.equal(s.careful_total_usd, null);
  assert.ok(s.token_estimate_usd > 0);
  assert.equal(s.rent.usd, null);
  assert.ok(Math.abs(s.rent.sol - 0.006) < 1e-12);
});

test("adapter fills shape without inventing values", () => {
  const w = adaptWallet({
    address: "abc",
    sol: { lamports: "1000000000" },
    tokens: [{ mint: MINT, amount: 1 }, { nope: true }, null],
    notes: ["  a note  ", ""],
  });
  assert.equal(w.sol.lamports, 1000000000);
  assert.equal(w.sol.price_usd, null);
  assert.equal(w.tokens.length, 1);
  assert.deepEqual(w.notes, ["a note"]);
  assert.equal(adaptWallet(null), null);
});

test("formatting", () => {
  assert.equal(formatUsd(2152.548862), "$2,152.55");
  assert.equal(formatUsd(41102.4), "$41,102");
  assert.equal(formatUsd(null), "—");
  assert.equal(formatUsd(0.00341), "$0.0034");
  assert.equal(formatIdr(39600000), "Rp39.600.000");
  assert.equal(formatIdr(null), "—");
  assert.equal(shortAddress("AEPXPKxWbKAspcK9XMwc2kiwDJnzCzaqL31NbSLtq5k1"), "AEPX…q5k1");
});

test("puddle pool: absurd spot arithmetic is a Ghost, not Dust", () => {
  const r = classifyToken({
    mint: "2BRrXoWTGhqoc6qzDuR4diZdQYG9CfaBW4jZ5rSsaNJr",
    name: "Greenies", symbol: "GREEN", amount: 602500, decimals: 6,
    price_usd: 3452.9555021208, wallet_visible_price_usd: 3452.9555021208,
    price_source: "geckoterminal", total_reserve_usd: 0.5268,
    pool: { reserve_usd: 0.5268, volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, side: "base", price_usd: 3452.9555021208 },
    info: null,
  });
  assert.equal(r.verdict, "Ghost");
});

test("homoglyph USDT is a Trap, not a dollar", () => {
  const r = classifyToken({
    mint: "3zMH7teoH7EbW3xDpn9kWp2uuVLuZacDrARw9j7uh1Cc",
    name: "\u054D\u0405\u13A0\u0422", symbol: "\u054D\u0405\u13A0\u0422",
    amount: 1812348.138071, decimals: 6, price_usd: 0.998408209,
    wallet_visible_price_usd: null, price_source: "pool-spot",
    total_reserve_usd: 1010298.1351,
    pool: { reserve_usd: 1010298.1351, volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, side: "base", price_usd: 0.998408209 },
    info: { top10_percentage: 12.56, holders_count: 5000, gt_score: 50, is_honeypot: "unknown" },
  });
  assert.equal(r.verdict, "Trap");
});

test("inconsistent reserve: quiet pool cannot claim many times the token total", () => {
  const r = classifyToken({
    mint: "11111111111111111111111111111112", name: "Quiet", symbol: "QUIET",
    amount: 1000000, decimals: 6, price_usd: 1, wallet_visible_price_usd: null,
    price_source: "pool-spot", total_reserve_usd: 20000,
    pool: { reserve_usd: 500000000, volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, side: "base", price_usd: 1 },
    info: { top10_percentage: 50, holders_count: 1000, gt_score: 50, is_honeypot: "unknown" },
  });
  assert.ok(r.estimate_usd < 10000);
  assert.match(r.warnings.join(" "), /contradicts itself/);
});

test("failed holder check: material token is Unchecked, never Dust in the total", () => {
  // The 11 Dec 2026 clean-browser regression: JARVIS-shaped concentrated
  // silence whose info call failed used to fall through to Dust and
  // inflate the careful total by its pool estimate.
  const jarvis = token({
    name: "Jarvis", symbol: "JARVIS", amount: 51097621, price_usd: 0.00000453624661,
    wallet_visible_price_usd: null, price_source: "pool-spot", total_reserve_usd: 3397.76,
    pool: { reserve_usd: 3559.26, volume_h24_usd: 0, buys_h24: 0, sells_h24: 0, side: "base", price_usd: 0.00000453624661 },
    info: null, info_status: "failed",
  });
  const r = classifyToken(jarvis);
  assert.equal(r.verdict, "Unchecked");
  assert.match(r.reasons.join(" "), /Held out, not counted/);
  const s = summarizeWallet({
    sol: { amount: 1, price_usd: 100, idr_per_usd: 16000 },
    accounts: { empty: 0, empty_rent_lamports: 0 },
    tokens: [jarvis],
  });
  assert.equal(s.counts.Unchecked, 1);
  assert.ok(s.unchecked_gross_usd > 200);
  assert.equal(s.token_estimate_usd, 0); // not a cent of it in the total
  assert.equal(s.careful_total_usd, 100);
  assert.equal(s.hidden_count, 0); // hidden money stays Treasure + Dust only
  // Capped and never-reached are the same refusal; a landed check that
  // clears the token is not.
  assert.equal(classifyToken({ ...jarvis, info_status: "capped" }).verdict, "Unchecked");
  assert.equal(classifyToken({ ...jarvis, info_status: "unchecked" }).verdict, "Unchecked");
  assert.notEqual(classifyToken(token({ info_status: "checked" })).verdict, "Unchecked");
  // Crumbs under $1 get no check and stay Dust; frozen snapshots (no
  // info_status at all) keep their labelled numbers.
  assert.equal(classifyToken({ ...jarvis, amount: 1000 }).verdict, "Dust");
  assert.equal(classifyToken({ ...jarvis, info_status: undefined }).verdict, "Dust");
});

test("deterministic Traps need no holder check: fake USDC and homoglyph stay Trap", () => {
  const fake = token({ name: "USD Coin", symbol: "USDC", info: null, info_status: "failed" });
  assert.equal(classifyToken(fake).verdict, "Trap");
  const homoglyph = token({
    name: "\u054D\u0405\u13A0\u0422", symbol: "\u054D\u0405\u13A0\u0422", info: null, info_status: "unchecked",
  });
  assert.equal(classifyToken(homoglyph).verdict, "Trap");
});
