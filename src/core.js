// Attic core — pure, dependency-free logic shared by the browser app and
// the Node tests. Nothing in here touches the network, the DOM, or storage.
//
// The one idea everything serves: a wallet screen is not the truth. A token
// priced at $0 can still sit in a live pool, and a fat spot value can be a
// token nobody should count yet. So every verdict here has to explain
// itself in plain English, and the careful total never includes a Trap —
// or a material token whose holder check never answered (Unchecked).

// One build version for every local asset. GitHub Pages serves JS/CSS/JSON
// with Cache-Control: max-age=600, so on 11 Dec 2026 a browser that had
// visited minutes earlier kept running the previous build's modules under
// a fresh index.html — old verdicts, old totals, no error. Every local
// asset URL therefore carries ?v=<this>, including imports between
// modules, and the session cache key includes it too. Bump this on every
// shipped change; tests/cache.test.mjs fails if any URL disagrees.
export const BUILD_VERSION = "20261211-2";

export const CANONICAL_MINTS = Object.freeze({
  SOL: "So11111111111111111111111111111111111111112",
  WSOL: "So11111111111111111111111111111111111111112",
  USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
});

const CANONICAL_SET = new Set(Object.values(CANONICAL_MINTS));

export function isCanonicalMint(mint) {
  return typeof mint === "string" && CANONICAL_SET.has(mint);
}

/** Finite number from numbers or numeric strings, otherwise null. */
export function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function positive(value) {
  const n = num(value);
  return n !== null && n > 0 ? n : null;
}

// ---------------------------------------------------------------------------
// Safe text
//
// Token names are attacker-controlled. They arrive with bidi overrides that
// flip how an address reads, zero-width joiners that hide words from naive
// filters, and plain abuse. sanitizeText removes the tricks; the offensive
// check then decides whether what is left may be shown at all.
// ---------------------------------------------------------------------------

const INVISIBLE_OR_CONTROL =
  // C0 + C1 controls, DEL, soft hyphen, Arabic letter mark, zero-width
  // space/joiners, LRM/RLM, bidi embeddings/overrides, word joiner and
  // invisible operators, bidi isolates, BOM, Mongolian vowel separator.
  /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function sanitizeText(value, maxLength = 80) {
  if (value === null || value === undefined) return "";
  let text = String(value).replace(INVISIBLE_OR_CONTROL, "");
  text = text.replace(/\s+/g, " ").trim();
  if (maxLength > 0 && text.length > maxLength) {
    text = text.slice(0, Math.max(1, maxLength - 1)).trimEnd() + "…";
  }
  return text;
}

// Exact-word list: matched per token, never as a substring, so "Classic",
// "Assassin", "Scunthorpe" or "Dickens" survive. Mild words people put in
// honest meme names are left alone; this is about abuse, slurs and explicit
// sexual text a consumer page should not print.
const OFFENSIVE_WORDS = new Set([
  "fuck", "fucks", "fucked", "fucking", "fucker", "fuckers", "motherfucker",
  "motherfucking", "clusterfuck", "shit", "shits", "shitty", "shitcoin",
  "bullshit", "bitch", "bitches", "cunt", "cunts", "whore", "whores",
  "slut", "sluts", "bastard", "asshole", "assholes", "dickhead", "wanker",
  "prick", "twat", "pussy", "pussies", "cock", "dick", "penis", "vagina",
  "boobs", "tits", "titties", "cum", "cumshot", "dildo", "blowjob",
  "handjob", "deepthroat", "creampie", "gangbang", "milf", "hentai",
  "porn", "porno", "pornhub", "pornography", "xxx", "nsfw", "onlyfans",
  "nudes", "nude", "erotic", "fetish", "bdsm", "rape", "rapist", "raping",
  "pedo", "pedophile", "pedophilia", "paedo", "csam", "incest",
  "nigger", "niggers", "nigga", "niggas", "faggot", "faggots", "fag",
  "tranny", "retard", "retarded", "kike", "spic", "chink", "wetback",
  "hitler", "nazi", "nazis", "kkk", "swastika",
  // Indonesian explicit abuse — this product has Indonesian users.
  "kontol", "memek", "ngentot", "ngentod", "jancok", "jancuk", "bajingan",
  "bangsat", "pepek", "jembut", "lonte", "pelacur",
]);

// Unambiguous strings that are still abuse when glued into one word or
// spaced out with punctuation ("f.u.c.k", "fuckyou", "child-porn").
const OFFENSIVE_GLUE = [
  "fuck", "nigger", "nigga", "faggot", "pedophil", "childporn", "kiddieporn",
  "pornhub", "onlyfans", "ngentot", "kontol", "motherfuck", "shitcoin",
];

function foldForFilter(text) {
  return sanitizeText(text, 400)
    .normalize("NFKD")
    .replace(/[\u0300-\u036F]/g, "") // accents
    .toLowerCase()
    .replace(/[@4]/g, "a")
    .replace(/[0]/g, "o")
    .replace(/[1!|]/g, "i")
    .replace(/[3]/g, "e")
    .replace(/[$5]/g, "s")
    .replace(/[7]/g, "t");
}

export function isOffensiveText(value) {
  if (value === null || value === undefined) return false;
  const folded = foldForFilter(value);
  if (!folded) return false;
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => OFFENSIVE_WORDS.has(w))) return true;
  const glued = folded.replace(/[^a-z]/g, "");
  return OFFENSIVE_GLUE.some((term) => glued.includes(term));
}

const HIDDEN_NAME = "Hidden spam name";

function tokenField(token, key) {
  if (token && typeof token === "object") return token[key];
  return key === "name" ? token : null;
}

/** A name that is safe to print, whatever the mint authority typed. */
export function displayName(token) {
  const info = token && typeof token === "object" ? token.info : null;
  const raw = tokenField(token, "name");
  if (info && (info.is_nsfw === true || info.is_nsfw === "yes")) return HIDDEN_NAME;
  if (isOffensiveText(raw)) return HIDDEN_NAME;
  const clean = sanitizeText(raw, 64);
  return clean || "Unnamed token";
}

export function displaySymbol(token) {
  const info = token && typeof token === "object" ? token.info : null;
  const raw = tokenField(token, "symbol");
  if (info && (info.is_nsfw === true || info.is_nsfw === "yes")) return "•••";
  if (isOffensiveText(raw)) return "•••";
  return sanitizeText(raw, 16) || "—";
}

export function shortAddress(address, head = 4, tail = 4) {
  const clean = sanitizeText(address, 128).replace(/\s/g, "");
  if (clean.length <= head + tail + 1) return clean;
  return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

// ---------------------------------------------------------------------------
// Pools
//
// The expensive mistake in this whole category: reading the wrong side of a
// pool. If the token you hold is the QUOTE side and you take
// base_token_price_usd anyway, a few hundred dollars becomes a fantasy
// fortune. So the side is decided only by the relationship IDs — never by
// the pool's display name, which anyone can write.
// ---------------------------------------------------------------------------

function relationshipId(record, key) {
  const rel = record?.relationships?.[key];
  const data = Array.isArray(rel?.data) ? rel.data[0] : rel?.data;
  return data?.id ?? rel?.id ?? null;
}

function mintFromTokenId(id) {
  if (typeof id !== "string") return null;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

/** "base", "quote", or null when this pool does not contain the mint. */
export function poolSideForMint(poolRecord, mint) {
  if (!poolRecord || !mint) return null;
  if (mintFromTokenId(relationshipId(poolRecord, "base_token")) === mint) return "base";
  if (mintFromTokenId(relationshipId(poolRecord, "quote_token")) === mint) return "quote";
  return null;
}

export function poolPriceForMint(poolRecord, mint) {
  const side = poolSideForMint(poolRecord, mint);
  if (!side) return null;
  const attrs = poolRecord.attributes ?? poolRecord;
  return positive(
    side === "base" ? attrs.base_token_price_usd : attrs.quote_token_price_usd,
  );
}

/** GeckoTerminal JSON:API pool record -> Attic pool contract, or null. */
export function normalizePool(poolRecord, mint) {
  const side = poolSideForMint(poolRecord, mint);
  if (!side) return null;
  const a = poolRecord.attributes ?? poolRecord;
  const tx = a.transactions?.h24 ?? {};
  const dexId = relationshipId(poolRecord, "dex");
  return {
    address: a.address ?? mintFromTokenId(poolRecord.id) ?? null,
    name: sanitizeText(a.name, 80) || null,
    dex: typeof dexId === "string" ? dexId.replace(/^solana_/, "") : (a.dex ?? null),
    reserve_usd: num(a.reserve_in_usd ?? a.reserve_usd),
    volume_h24_usd: num(a.volume_usd?.h24 ?? a.volume_h24_usd),
    buys_h24: num(tx.buys ?? a.buys_h24),
    sells_h24: num(tx.sells ?? a.sells_h24),
    // Buyers + sellers is not unique traders, so never add them up and
    // pretend. Only a field that actually says unique counts.
    unique_traders_h24: num(
      a.unique_traders_h24 ?? tx.unique_traders ?? tx.unique ?? null,
    ),
    side,
    price_usd: poolPriceForMint(poolRecord, mint),
    created_at: a.pool_created_at ?? a.created_at ?? null,
  };
}

/**
 * What selling into the top pool alone might actually return, if the pool
 * behaves like a constant-product market: with gross spot value G and total
 * reserve R, the money side is about R/2, and the sale walks the price down
 * to (R/2)·G / (R/2 + G). Before fees, top pool only, no routing, not a
 * quote — a careful estimate, deliberately smaller than the spot number.
 */
export function cpmmEstimate(grossUsd, reserveUsd) {
  const g = positive(grossUsd);
  const r = positive(reserveUsd);
  if (g === null || r === null) return null;
  const depth = r / 2;
  return (depth * g) / (depth + g);
}

// ---------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------

const FAMOUS_SYMBOLS = new Set(["USDC", "USDT", "SOL", "WSOL"]);
// Look-alike letters are a real attack here: the incinerator holds a fake
// "USDT" spelled with Armenian, Cyrillic and Cherokee glyphs, priced near
// a dollar. Fold common confusables before checking famous names.
const CONFUSABLES = {
  "\u054D": "U", "\u0405": "S", "\u13A0": "D", "\u0422": "T",
  "\u0421": "C", "\u041E": "O", "\u0410": "A", "\u0415": "E",
  "\u041D": "H", "\u041A": "K", "\u041C": "M", "\u0420": "P",
  "\u0425": "X", "\u0412": "B", "\u13DA": "S", "\u13A2": "T",
  "\u13DF": "C", "\u13C4": "D", "\u00A7": "S", "\u0455": "s",
  "\u0442": "t", "\u0441": "c", "\u043E": "o", "\u0430": "a",
  "\u0435": "e", "\u0440": "p", "\u0445": "x",
};
function foldConfusables(text) {
  return [...String(text ?? "")].map((ch) => CONFUSABLES[ch] ?? ch).join("").normalize("NFKD");
}
const FAMOUS_NAMES =
  /\b(usd\s*coin|tether|wrapped\s*sol|wrapped\s*solana|usdc|usdt)\b/i;

export function impersonationReason(token) {
  if (!token || isCanonicalMint(token.mint)) return null;
  const symbol = foldConfusables(sanitizeText(token.symbol, 24)).toUpperCase().replace(/[^A-Z]/g, "");
  const name = foldConfusables(sanitizeText(token.name, 80));
  if (FAMOUS_SYMBOLS.has(symbol) || FAMOUS_NAMES.test(name)) {
    return "It borrows a famous token's name or symbol, but its mint address is not the real one. On Solana the mint is the identity — the name is just text anyone can type.";
  }
  return null;
}

function authorityPresent(value) {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    return v !== "" && v !== "no" && v !== "none" && v !== "false" && v !== "null";
  }
  return Boolean(value);
}

function honeypotFlagged(info) {
  const v = info?.is_honeypot;
  return v === true || v === 1 || (typeof v === "string" && /^(yes|true)$/i.test(v.trim()));
}

function activityOf(token) {
  const pool = token.pool ?? null;
  const buys = num(pool?.buys_h24);
  const sells = num(pool?.sells_h24);
  const trades = buys === null && sells === null ? null : (buys ?? 0) + (sells ?? 0);
  const volume = num(pool?.volume_h24_usd) ?? num(token.volume_h24_usd);
  const active = (trades !== null && trades > 0) || (volume !== null && volume > 0);
  const knownZero = !active && (trades === 0 || (trades === null && volume === 0));
  return { trades, volume, active, knownZero };
}

// Thresholds, in one place so the method page and the code cannot drift.
export const THRESHOLDS = Object.freeze({
  treasureGrossUsd: 1,
  treasureReserveUsd: 1000,
  deepPoolUsd: 10000, // deep enough to matter even on a quiet day
  thinPoolUsd: 10000,
  ghostReserveUsd: 100, // below this, a quoted price has no market behind it
  extremeTop10: 98,
  lowGtScore: 10,
});

/**
 * Classify one normalized token.
 * Returns { verdict, gross_usd, estimate_usd, hidden, reasons, warnings,
 * confidence }. Reasons say why the label; warnings say what could still
 * bite. A combination Trap is "do not count this yet", never an accusation:
 * concentration figures include pool and bonding-curve wallets, so no
 * single number is allowed to convict a token on its own.
 */
export function classifyToken(token) {
  const t = token ?? {};
  const info = t.info ?? null;
  const pool = t.pool ?? null;
  const canonical = isCanonicalMint(t.mint);
  const price = positive(t.price_usd) ?? positive(pool?.price_usd);
  const amount = num(t.amount);
  const gross = price !== null && amount !== null && amount > 0 ? price * amount : null;
  const reportedReserve = positive(pool?.reserve_usd);
  const totalReserve = positive(t.total_reserve_usd);
  // Feed reserves can contradict themselves: a quiet pool sometimes claims
  // many times its token's total reserve. When that happens, trust the
  // smaller total for verdicts and estimates instead of minting money from
  // an inconsistent field.
  const reserveInconsistent =
    reportedReserve !== null && totalReserve !== null && reportedReserve > totalReserve * 3;
  const reserve = reserveInconsistent ? totalReserve : reportedReserve;
  const { trades, active, knownZero } = activityOf(t);
  const hidden =
    (t.wallet_visible_price_usd === null || t.wallet_visible_price_usd === undefined) &&
    (t.price_source === "pool-spot" || positive(pool?.price_usd) !== null) &&
    price !== null;
  const top10 = num(info?.top10_percentage);
  const holders = num(info?.holders_count);
  const gtScore = num(info?.gt_score);
  const reasons = [];
  const warnings = [];

  // Canonical USDC/USDT/SOL trade in markets far deeper than any single
  // pool a data feed happens to list first, so their careful estimate is
  // the gross itself — walking a CLMM "top pool" through a CPMM formula
  // would invent slippage that is not there.
  const estimate = canonical ? gross : cpmmEstimate(gross, reserve);

  const finish = (verdict, confidence) => ({
    verdict,
    gross_usd: gross,
    estimate_usd: estimate,
    hidden,
    reasons,
    warnings,
    confidence,
  });

  const collectWarnings = () => {
    if (!canonical) {
      if (knownZero) {
        warnings.push(
          "Nobody traded it in the last 24 hours. A pool can hold money and still be a room nobody visits — check again before counting on it.",
        );
      }
      if (reserve !== null && reserve < THRESHOLDS.thinPoolUsd) {
        warnings.push(
          `The deepest pool holds only ${formatUsd(reserve)}. Selling into it moves the price against you fast.`,
        );
      }
      if (top10 !== null && top10 >= 80) {
        warnings.push(
          `The ten biggest wallets hold ${top10.toFixed(1)}% of supply. That figure includes pool and bonding-curve wallets, so it is a caution, not a verdict by itself.`,
        );
      }
      if (gtScore !== null && gtScore < 30) {
        warnings.push(`GeckoTerminal's trust score for it is low (${gtScore.toFixed(0)} of 100).`);
      }
      if (info && !honeypotFlagged(info) && String(info.is_honeypot ?? "unknown").toLowerCase() !== "no") {
        warnings.push("The honeypot check came back unknown. Unknown is not a safety clearance.");
      }
    }
    if (authorityPresent(info?.mint_authority)) {
      warnings.push(
        canonical
          ? "The issuer can still mint more of it, as with most major stablecoins."
          : "A mint authority still exists: whoever holds it can print more supply.",
      );
    }
    if (authorityPresent(info?.freeze_authority)) {
      warnings.push(
        canonical
          ? "The issuer can freeze accounts, as with most major stablecoins."
          : "A freeze authority still exists: whoever holds it can freeze your tokens where they sit.",
      );
    }
    if (gross !== null && estimate !== null && gross > 0 && estimate < gross * 0.7) {
      warnings.push(
        `The spot value flatters it: selling into the deepest pool alone looks closer to ${formatUsd(estimate)} than ${formatUsd(gross)}, before fees.`,
      );
    }
    if (reserveInconsistent) {
      warnings.push(
        `The data feed contradicts itself here: the pool claims ${formatUsd(reportedReserve)} while the token's total reserve is ${formatUsd(totalReserve)}. Attic uses the smaller number.`,
      );
    }
    if (t.decimals === 0 && amount !== null && amount <= 10) {
      warnings.push("Zero decimals and a tiny count — this may be an NFT or similar, and Attic does not value NFTs.");
    }
  };

  // 1. Certain traps.
  const impersonation = impersonationReason(t);
  if (impersonation) {
    reasons.push(impersonation);
    reasons.push("Do not count this at all, and never visit a site it advertises.");
    collectWarnings();
    return finish("Trap", "high");
  }
  if (honeypotFlagged(info)) {
    reasons.push(
      "GeckoTerminal flags this token as a honeypot: buying may work while selling is blocked or punished. Do not count this.",
    );
    collectWarnings();
    return finish("Trap", "high");
  }

  // 2. Ghosts: nothing to price, or no market evidence behind a price.
  if (price === null || gross === null) {
    reasons.push(
      "No usable price anywhere we looked — not in wallet pricing, not in a live pool. It may be dead, brand new, or an NFT; either way there is no honest number to put on it.",
    );
    collectWarnings();
    return finish("Ghost", "low");
  }
  const bestReserve = Math.max(reserve ?? 0, totalReserve ?? 0);
  if (!canonical && bestReserve < THRESHOLDS.ghostReserveUsd) {
    reasons.push(
      bestReserve > 0
        ? `A price exists on paper, but the deepest market behind it holds only ${formatUsd(bestReserve)}. That is not a market, it is a puddle — spot arithmetic over a huge supply would invent money, so Attic counts nothing.`
        : "A price exists on paper, but no pool with actual money behind it. A price without a market is a rumour, so Attic counts nothing.",
    );
    collectWarnings();
    return finish("Ghost", "low");
  }

  // 3. Combination traps. Each needs several bad facts at once, because
  // any one of them has an innocent explanation.
  if (!canonical) {
    const thinOrUnknownPool = reserve === null || reserve < THRESHOLDS.thinPoolUsd;
    const extremeAndAlone =
      top10 !== null &&
      top10 >= THRESHOLDS.extremeTop10 &&
      knownZero &&
      ((holders !== null && holders <= 50) || (holders === null && thinOrUnknownPool));
    const distrustedAndConcentrated =
      gtScore !== null &&
      gtScore < THRESHOLDS.lowGtScore &&
      top10 !== null &&
      top10 >= 90 &&
      (knownZero || (trades !== null && trades <= 2));
    const distrustedAndQuiet =
      gtScore !== null &&
      gtScore < THRESHOLDS.lowGtScore &&
      knownZero &&
      ((holders !== null && holders <= 100) || (top10 !== null && top10 >= 85));
    if (extremeAndAlone || distrustedAndConcentrated || distrustedAndQuiet) {
      const facts = [];
      if (top10 !== null) facts.push(`the ten biggest wallets hold ${top10.toFixed(1)}% of supply`);
      if (holders !== null) facts.push(`only ${formatAmount(holders)} wallets hold it at all`);
      if (knownZero) facts.push("nobody traded it in the last 24 hours");
      if (gtScore !== null && gtScore < THRESHOLDS.lowGtScore) {
        facts.push(`GeckoTerminal's trust score is ${gtScore.toFixed(0)} of 100`);
      }
      reasons.push(
        `Do not count this yet: ${facts.join(", ")}. That combination is what abandoned launches and staged pools look like — it is not proof of a scam, and the spot value is not money you can rely on.`,
      );
      if (hidden) {
        reasons.push("Your wallet shows $0 for it. Here, the wallet is closer to right than the pool price is.");
      }
      collectWarnings();
      return finish("Trap", "medium");
    }
  }

  // 4. Unchecked: a material live token whose holder/authority check did
  // not answer, was capped out, or was never reached. Measured 11 Dec
  // 2026: every combination Trap in the charity wallet needed that check,
  // so letting a failed check fall through to Dust quietly promoted
  // concentrated silence into the careful total. A missing answer is not
  // evidence of safety, so the token is held out of every total until a
  // check actually lands. Only the live path sets info_status; frozen
  // snapshots carry their own labelled coverage and keep their numbers.
  // Deterministic Traps and Ghosts above never needed the check, and
  // crumbs under $1 stay Dust — no check is spent on them either.
  if (
    !canonical &&
    !info &&
    gross >= THRESHOLDS.treasureGrossUsd &&
    ["failed", "capped", "unchecked"].includes(t.info_status)
  ) {
    const why =
      t.info_status === "capped"
        ? "this live read's holder-check cap was spent on bigger balances first"
        : t.info_status === "failed"
          ? "the holder and authority check did not answer, even after a retry"
          : "enrichment stopped before its holder and authority check was reached";
    reasons.push(
      `Held out, not counted: ${formatUsd(gross)} at spot, but ${why}. Concentration plus silence is exactly what that check exists to catch, so Attic will not promote an unanswered question into the total. Read the wallet again in a minute and it may get a real verdict.`,
    );
    if (hidden) {
      reasons.push("Your wallet shows $0 for it. Until the check answers, $0 is the safer number.");
    }
    collectWarnings();
    return finish("Unchecked", "low");
  }

  // 5. Treasure or Dust.
  if (hidden) {
    reasons.push(
      "Hidden: the pricing most wallets use has no price for this token, so it shows as $0 — but a live pool still prices it.",
    );
  }
  if (canonical) {
    if (gross >= THRESHOLDS.treasureGrossUsd) {
      reasons.push(
        "The real, canonical mint, trading in deep markets everywhere. The careful estimate is the full spot value; no single pool gets to invent slippage for this one.",
      );
      collectWarnings();
      return finish("Treasure", "high");
    }
    reasons.push("The real, canonical mint — just not much of it left.");
    collectWarnings();
    return finish("Dust", "high");
  }

  const deepEnough = reserve !== null && reserve >= THRESHOLDS.deepPoolUsd;
  if (
    gross >= THRESHOLDS.treasureGrossUsd &&
    reserve !== null &&
    reserve >= THRESHOLDS.treasureReserveUsd &&
    (active || deepEnough)
  ) {
    reasons.push(
      active
        ? `Worth ${formatUsd(gross)} at spot, with ${formatUsd(reserve)} in its deepest pool and people actually trading it in the last 24 hours.`
        : `Worth ${formatUsd(gross)} at spot, and its deepest pool still holds ${formatUsd(reserve)} even though the last 24 hours were quiet. Material money in a real pool — worth a careful look, not a celebration yet.`,
    );
    collectWarnings();
    return finish("Treasure", active ? (hidden ? "medium" : "high") : "low");
  }

  if (gross < THRESHOLDS.treasureGrossUsd) {
    reasons.push(`Real, priced, and worth ${formatUsd(gross)} at spot. Crumbs are still crumbs.`);
  } else if (reserve === null || reserve < THRESHOLDS.treasureReserveUsd) {
    reasons.push(
      `${formatUsd(gross)} at spot, but the deepest pool is too shallow to trust that number. Counted gently, if at all.`,
    );
  } else {
    reasons.push(
      `${formatUsd(gross)} at spot in a modest pool, with no recent trading to prove anyone still wants it. Not treasure until the room shows signs of life.`,
    );
  }
  collectWarnings();
  return finish("Dust", active ? "medium" : "low");
}

// ---------------------------------------------------------------------------
// Wallet summary
// ---------------------------------------------------------------------------

export function toIdr(usd, idrPerUsd) {
  const u = num(usd);
  const rate = positive(idrPerUsd);
  return u === null || rate === null ? null : u * rate;
}

/**
 * Totals a person can act on without being lied to. Native SOL stays
 * separate, hidden money is Treasure + Dust only, Trap gross is reported
 * as excluded and never added, Unchecked spot value likewise, and the
 * careful total is native SOL plus
 * Treasure and Dust pool estimates — nothing else.
 */
export function summarizeWallet(wallet) {
  const w = wallet ?? {};
  const tokens = Array.isArray(w.tokens) ? w.tokens : [];
  const items = tokens.map((token) => ({ token, ...classifyToken(token) }));
  const counts = { Treasure: 0, Dust: 0, Trap: 0, Unchecked: 0, Ghost: 0 };
  for (const item of items) counts[item.verdict] += 1;

  const sum = (list, key) =>
    list.reduce((acc, i) => acc + (num(i[key]) ?? 0), 0);
  const treasure = items.filter((i) => i.verdict === "Treasure");
  const dust = items.filter((i) => i.verdict === "Dust");
  const trap = items.filter((i) => i.verdict === "Trap");
  const unchecked = items.filter((i) => i.verdict === "Unchecked");
  const hiddenCounted = items.filter(
    (i) => i.hidden && (i.verdict === "Treasure" || i.verdict === "Dust"),
  );
  const visibleTreasure = treasure.filter((i) => !i.hidden);

  const solAmount = num(w.sol?.amount) ??
    (num(w.sol?.lamports) !== null ? num(w.sol.lamports) / 1e9 : null);
  const solPrice = positive(w.sol?.price_usd);
  const nativeSolUsd =
    solAmount !== null && solPrice !== null ? solAmount * solPrice : null;
  const idrPerUsd = positive(w.sol?.idr_per_usd);

  const rentLamports = num(w.accounts?.empty_rent_lamports) ?? 0;
  const rentSol = rentLamports / 1e9;
  const rentUsd = solPrice !== null ? rentSol * solPrice : null;

  const treasureEstimate = sum(treasure, "estimate_usd");
  const dustEstimate = sum(dust, "estimate_usd");
  const tokenEstimate = treasureEstimate + dustEstimate;
  const carefulTotal =
    nativeSolUsd !== null
      ? nativeSolUsd + tokenEstimate
      : solAmount === 0
        ? tokenEstimate
        : null;

  const summary = {
    items,
    counts,
    native_sol_amount: solAmount,
    native_sol_price_usd: solPrice,
    native_sol_usd: nativeSolUsd,
    treasure_gross_usd: sum(treasure, "gross_usd"),
    treasure_estimate_usd: treasureEstimate,
    visible_treasure_gross_usd: sum(visibleTreasure, "gross_usd"),
    visible_treasure_estimate_usd: sum(visibleTreasure, "estimate_usd"),
    hidden_count: hiddenCounted.length,
    hidden_gross_usd: sum(hiddenCounted, "gross_usd"),
    hidden_estimate_usd: sum(hiddenCounted, "estimate_usd"),
    hidden_treasure_gross_usd: sum(hiddenCounted.filter((i) => i.verdict === "Treasure"), "gross_usd"),
    hidden_treasure_estimate_usd: sum(hiddenCounted.filter((i) => i.verdict === "Treasure"), "estimate_usd"),
    hidden_dust_gross_usd: sum(hiddenCounted.filter((i) => i.verdict === "Dust"), "gross_usd"),
    hidden_dust_estimate_usd: sum(hiddenCounted.filter((i) => i.verdict === "Dust"), "estimate_usd"),
    dust_gross_usd: sum(dust, "gross_usd"),
    dust_estimate_usd: dustEstimate,
    trap_gross_usd: sum(trap, "gross_usd"),
    trap_unpriced_count: trap.filter((i) => i.gross_usd === null).length,
    unchecked_count: unchecked.length,
    unchecked_gross_usd: sum(unchecked, "gross_usd"),
    ghost_count: counts.Ghost,
    estimates_missing: items.filter(
      (i) => (i.verdict === "Treasure" || i.verdict === "Dust") && i.estimate_usd === null,
    ).length,
    token_estimate_usd: tokenEstimate,
    careful_total_usd: carefulTotal,
    idr_per_usd: idrPerUsd,
    rent: {
      accounts: num(w.accounts?.empty) ?? 0,
      lamports: rentLamports,
      sol: rentSol,
      usd: rentUsd,
      idr: toIdr(rentUsd, idrPerUsd),
    },
  };
  summary.careful_total_idr = toIdr(carefulTotal, idrPerUsd);
  summary.native_sol_idr = toIdr(nativeSolUsd, idrPerUsd);
  summary.hidden_estimate_idr = toIdr(summary.hidden_estimate_usd, idrPerUsd);
  summary.trap_gross_idr = toIdr(summary.trap_gross_usd, idrPerUsd);
  return summary;
}

// ---------------------------------------------------------------------------
// Tolerant snapshot adapter
//
// Snapshots are produced by a sibling script and the live path by api.js;
// both aim at the same contract, but a static page should not white-screen
// because a number arrived as a string or a section went missing. This
// fills shape, never invents values.
// ---------------------------------------------------------------------------

export function adaptWallet(data) {
  if (!data || typeof data !== "object") return null;
  const tokens = Array.isArray(data.tokens) ? data.tokens : [];
  return {
    schema_version: data.schema_version ?? 1,
    kind: data.kind ?? "wallet-snapshot",
    label: sanitizeText(data.label, 120) || null,
    address: typeof data.address === "string" ? data.address : null,
    generated_at: data.generated_at ?? data.generatedAt ?? null,
    mode: data.mode ?? "snapshot",
    sources: Array.isArray(data.sources) ? data.sources.map((s) => sanitizeText(s, 80)) : [],
    sol: {
      lamports: num(data.sol?.lamports),
      amount: num(data.sol?.amount),
      price_usd: num(data.sol?.price_usd),
      idr_per_usd: num(data.sol?.idr_per_usd),
      fx_updated_at: data.sol?.fx_updated_at ?? null,
    },
    accounts: {
      total: num(data.accounts?.total),
      nonzero: num(data.accounts?.nonzero),
      empty: num(data.accounts?.empty) ?? 0,
      empty_rent_lamports: num(data.accounts?.empty_rent_lamports) ?? 0,
      spl: num(data.accounts?.spl),
      token2022: num(data.accounts?.token2022),
      truncated: Boolean(data.accounts?.truncated),
      classified: num(data.accounts?.classified) ?? tokens.length,
    },
    tokens: tokens.filter((t) => t && typeof t === "object" && t.mint),
    notes: Array.isArray(data.notes) ? data.notes.map((n) => sanitizeText(n, 500)).filter(Boolean) : [],
    calls: data.calls ?? {},
  };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

export function formatUsd(value) {
  const n = num(value);
  if (n === null) return "—";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs > 0 && abs < 0.01) {
    return `${sign}$${abs.toPrecision(2)}`;
  }
  const body = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: abs >= 10000 ? 0 : 2,
    maximumFractionDigits: abs >= 10000 ? 0 : 2,
  }).format(abs);
  return `${sign}$${body}`;
}

export function formatIdr(value) {
  const n = num(value);
  if (n === null) return "—";
  const sign = n < 0 ? "-" : "";
  // Manual grouping so the rupiah figure reads the same in every runtime.
  const rounded = String(Math.round(Math.abs(n)));
  const grouped = rounded.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp${grouped}`;
}

export function formatAmount(value) {
  const n = num(value);
  if (n === null) return "—";
  if (n !== 0 && Math.abs(n) < 0.000001) return n.toExponential(2);
  return new Intl.NumberFormat("en-US", {
    maximumSignificantDigits: 8,
    maximumFractionDigits: 6,
  }).format(n);
}
