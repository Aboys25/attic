// Attic UI. Everything data-shaped is built with textContent, never
// innerHTML: token names are attacker-controlled text and this page treats
// them that way even after core.js has cleaned them.

import {
  BUILD_VERSION,
  adaptWallet,
  classifyToken,
  displayName,
  displaySymbol,
  formatAmount,
  formatIdr,
  formatUsd,
  isCanonicalMint,
  num,
  sanitizeText,
  shortAddress,
  summarizeWallet,
  toIdr,
} from "./core.js?v=20261211-3";
import { fetchLiveWallet } from "./api.js?v=20261211-3";

const VERDICTS = ["Treasure", "Dust", "Trap", "Unchecked", "Ghost"];
const SHELF_BLURBS = {
  Treasure: "Material money in a real pool. Quiet ones say so — check the confidence before celebrating.",
  Dust: "Real, priced, and small or shallow or silent. Counted at the pool estimate, not the flattering number.",
  Trap: "Spot value you should not count: borrowed names, honeypot flags, or concentrated silence. Excluded from every total above.",
  Unchecked: "Material spot value, but the holder and authority check never answered. Held out of every total — a missing answer is not evidence of safety.",
  Ghost: "No usable price, or a price with no market behind it. Attic prints no number rather than a made-up one.",
};

const state = {
  wallet: null,
  summary: null,
  partial: false,
  filter: "All",
  currency: "USD",
  incinerator: undefined, // undefined = not asked yet, null = not in this build
};

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function add(parent, ...children) {
  for (const child of children) if (child) parent.append(child);
  return parent;
}

// --- money & time -------------------------------------------------------------

function rate() {
  return state.summary?.idr_per_usd ?? state.wallet?.sol?.idr_per_usd ?? null;
}

/** USD value in the chosen currency; rupiah only when a real rate exists. */
function money(usd) {
  if (usd === null || usd === undefined) return "—";
  if (state.currency === "IDR" && rate()) return formatIdr(toIdr(usd, rate()));
  return formatUsd(usd);
}

function otherMoney(usd) {
  if (usd === null || usd === undefined || !rate()) return null;
  return state.currency === "IDR" ? formatUsd(usd) : formatIdr(toIdr(usd, rate()));
}

function formatTime(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return sanitizeText(iso, 40);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZoneName: "short",
  }).format(date);
}

const DEX_NAMES = {
  raydium: "Raydium", "raydium-clmm": "Raydium CLMM", orca: "Orca",
  meteora: "Meteora", "meteora-damm-v2": "Meteora DAMM v2",
  "meteora-dlmm": "Meteora DLMM", "pump-fun": "pump.fun", pumpswap: "PumpSwap",
  lifinity: "Lifinity", phoenix: "Phoenix", "openbook": "OpenBook",
  "fluxbeam": "FluxBeam", "saber": "Saber", "crema": "Crema",
};

function dexName(dex) {
  if (!dex) return "an unnamed venue";
  const key = String(dex).toLowerCase();
  return DEX_NAMES[key] ??
    sanitizeText(dex, 40).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

async function copyText(text, button, doneLabel = "Copied") {
  const original = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = el("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  button.textContent = doneLabel;
  setTimeout(() => { button.textContent = original; }, 1600);
}

function copyButton(label, getText, ariaLabel) {
  const button = el("button", "copy-button", label);
  button.type = "button";
  if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
  button.addEventListener("click", () => copyText(getText(), button));
  return button;
}

// --- token cards ----------------------------------------------------------------

function poolLine(item) {
  const { token } = item;
  if (isCanonicalMint(token.mint)) {
    return "Canonical mint, trading in deep markets everywhere — no single pool's reserve is used as evidence or as slippage.";
  }
  const pool = token.pool;
  if (!pool) {
    return token.total_reserve_usd
      ? `No single top pool was returned; ${formatUsd(token.total_reserve_usd)} of reserve is reported across pools.`
      : "No live pool with money behind it was found.";
  }
  const parts = [];
  parts.push(
    pool.reserve_usd !== null && pool.reserve_usd !== undefined
      ? `Deepest pool holds ${formatUsd(pool.reserve_usd)} on ${dexName(pool.dex)}`
      : `Deepest pool is on ${dexName(pool.dex)} (reserve not reported)`,
  );
  const buys = num(pool.buys_h24);
  const sells = num(pool.sells_h24);
  if (buys !== null || sells !== null) {
    const trades = (buys ?? 0) + (sells ?? 0);
    parts.push(trades === 0 ? "0 trades in 24h" : `${formatAmount(trades)} trades in 24h (${formatAmount(buys ?? 0)} buys, ${formatAmount(sells ?? 0)} sells)`);
  }
  if (num(pool.volume_h24_usd)) parts.push(`${formatUsd(pool.volume_h24_usd)} volume in 24h`);
  if (pool.side) parts.push(`priced from the ${pool.side} side, by mint`);
  return parts.join(" · ") + ".";
}

function factLine(item) {
  const { token } = item;
  const info = token.info ?? {};
  const facts = [];
  if (num(info.holders_count) !== null) facts.push(`${formatAmount(info.holders_count)} holders`);
  if (num(info.top10_percentage) !== null) facts.push(`top 10 wallets ${num(info.top10_percentage).toFixed(1)}% (pools included)`);
  if (num(info.gt_score) !== null) facts.push(`GeckoTerminal trust score ${num(info.gt_score).toFixed(0)}/100`);
  if (info.gt_verified) facts.push("GeckoTerminal-verified");
  if (token.price_source === "pool-spot") facts.push("price from the live pool, not wallet pricing");
  else if (token.price_source === "geckoterminal") facts.push("price from GeckoTerminal token pricing");
  if (Array.isArray(token.programs) && token.programs.length) {
    facts.push(token.programs.map((p) => (p === "token2022" ? "Token-2022" : "SPL")).join(" + "));
  }
  if (num(token.account_count) > 1) facts.push(`${token.account_count} token accounts combined`);
  if (token.pool?.created_at) facts.push(`pool since ${formatTime(token.pool.created_at)?.replace(/,.*$/, "") ?? ""}`);
  return facts.join(" · ");
}

function tokenCard(item) {
  const { token, verdict, gross_usd: gross, estimate_usd: estimate, hidden } = item;
  const card = el("article", `card verdict-${verdict.toLowerCase()}`);

  const top = el("div", "card-top");
  add(top, el("span", "verdict-tag", verdict));
  if (hidden) add(top, el("span", "hidden-badge", "Hidden — $0 in wallet"));
  add(top, el("span", "confidence", `${item.confidence} confidence`));
  add(card, top);

  add(card, el("h4", "card-name", displayName(token)));
  add(card, el("p", "card-symbol", displaySymbol(token)));
  const amount = el("p", "card-amount");
  add(amount, el("strong", null, formatAmount(token.amount)), document.createTextNode(` ${displaySymbol(token)} held`));
  add(card, amount);

  const moneyBox = el("div", "card-money");
  if (gross === null) {
    add(moneyBox, el("p", "money-none", "No honest number. Attic would rather leave this blank than invent one."));
  } else if (verdict === "Trap" || verdict === "Unchecked") {
    const spot = el("div", "money-row");
    add(spot, el("span", "money-label", "Spot value, excluded"), el("span", "money-value", money(gross)));
    const counted = el("div", "money-row estimate");
    add(counted, el("span", "money-label", "Counted in the total"), el("span", "money-value", money(0)));
    add(moneyBox, spot, counted);
  } else {
    const spot = el("div", "money-row");
    add(spot, el("span", "money-label", "Spot value"), el("span", "money-value", money(gross)));
    const est = el("div", "money-row estimate");
    add(
      est,
      el("span", "money-label", isCanonicalMint(token.mint) ? "Careful estimate (canonical)" : "Careful pool estimate, before fees"),
      el("span", "money-value", estimate === null ? "—" : money(estimate)),
    );
    add(moneyBox, spot, est);
    if (estimate === null) {
      add(moneyBox, el("p", "money-none", "No top-pool reserve was returned, so no pool estimate is claimed."));
    }
  }
  add(card, moneyBox);

  add(card, el("p", "card-pool", poolLine(item)));

  const reasons = el("ul", "card-reasons");
  for (const reason of item.reasons) add(reasons, el("li", null, reason));
  add(card, reasons);

  const facts = factLine(item);
  if (item.warnings.length || facts) {
    const details = el("details", "card-why");
    add(details, el("summary", null,
      item.warnings.length ? `Cautions (${item.warnings.length}) and facts` : "Facts"));
    if (item.warnings.length) {
      const list = el("ul", "warnings");
      for (const warning of item.warnings) add(list, el("li", null, warning));
      add(details, list);
    }
    if (facts) add(details, el("p", "card-facts", facts));
    add(card, details);
  }

  const foot = el("div", "card-foot");
  add(foot, el("span", "mint", `mint ${shortAddress(token.mint, 6, 6)}`));
  add(foot, copyButton("Copy mint", () => token.mint, `Copy mint address of ${displayName(token)}`));
  add(card, foot);
  return card;
}

// --- wallet results ---------------------------------------------------------------

function totalCard(className, label, value, sub) {
  const card = el("div", `total-card ${className}`);
  add(card, el("p", "total-label", label), el("p", "total-value", value));
  if (sub) add(card, el("p", "total-sub", sub));
  return card;
}

function renderWallet({ focusId = null } = {}) {
  const root = $("results");
  root.replaceChildren();
  const { wallet, summary: s } = state;
  if (!wallet || !s) return;

  const isLive = wallet.mode === "live";
  add(root, el("p", "eyebrow", isLive ? "Live read · read-only" : "Snapshot · one labelled moment"));
  add(root, el("h2", "results-title", wallet.label || "Inside this wallet"));

  const meta = el("div", "wallet-meta");
  const badge = el("span", `chip mode-badge${state.partial ? " partial" : isLive ? " live" : ""}`,
    state.partial ? "Partial live read" : isLive ? "Live" : "Snapshot");
  add(meta, badge);
  if (wallet.address) {
    const chip = el("span", "chip mono", shortAddress(wallet.address, 8, 8));
    add(chip, copyButton("Copy", () => wallet.address, "Copy wallet address"));
    add(meta, chip);
  }
  const when = formatTime(wallet.generated_at);
  if (when) add(meta, el("span", "chip", `${isLive ? "Read" : "Taken"} ${when}`));
  const accounts = wallet.accounts ?? {};
  if (num(accounts.total) !== null) {
    add(meta, el("span", "chip",
      `${formatAmount(accounts.total)} token accounts · ${formatAmount(accounts.classified ?? wallet.tokens.length)} mints classified${accounts.truncated ? " (capped)" : ""}`));
  }
  add(root, meta);

  // Headline
  const headline = el("div", "headline");
  const careful = s.careful_total_usd;
  add(headline, el("p", "headline-label",
    careful !== null ? "Careful total — what deserves counting" : "Counted tokens — SOL price unavailable"));
  const headlineUsd = careful !== null ? careful : s.token_estimate_usd;
  add(headline, el("p", "headline-amount", money(headlineUsd)));
  const alt = otherMoney(headlineUsd);
  if (alt) add(headline, el("p", "headline-alt", `≈ ${alt}`));
  else if (!rate()) add(headline, el("p", "headline-alt", "Rupiah unavailable this read — not guessed."));
  const noteParts = [];
  if (careful !== null) {
    noteParts.push(
      `Native SOL (${money(s.native_sol_usd ?? 0)}) plus Treasure and Dust pool estimates (${money(s.token_estimate_usd)}), before fees, top pool only, no routing. Not a quote, and not a promise it can all be recovered.`,
    );
  } else {
    noteParts.push(
      `Treasure and Dust pool estimates only, before fees. The wallet also holds ${formatAmount(s.native_sol_amount)} SOL, but the SOL price call failed, so no combined total is claimed.`,
    );
  }
  if (s.trap_gross_usd > 0) {
    noteParts.push(`${money(s.trap_gross_usd)} of Trap spot value is deliberately not in this number.`);
  }
  if (s.unchecked_count > 0) {
    noteParts.push(`${money(s.unchecked_gross_usd)} of Unchecked spot value is held out too — its holder checks never answered, so it earns no place in the total yet.`);
  }
  if (s.hidden_count > 0) {
    noteParts.push(`${money(s.hidden_estimate_usd)} of it was hidden behind $0 wallet pricing.`);
  }
  add(headline, el("p", "headline-note", noteParts.join(" ")));
  add(root, headline);

  // Totals
  const grid = el("div", "totals-grid");
  add(grid, totalCard("total-sol", "Native SOL",
    s.native_sol_usd !== null ? money(s.native_sol_usd) : `${formatAmount(s.native_sol_amount)} SOL`,
    s.native_sol_usd !== null
      ? `${formatAmount(s.native_sol_amount)} SOL at ${formatUsd(s.native_sol_price_usd)}, kept separate from tokens — it was never forgotten, just sitting there.`
      : "Price unavailable this read; the balance itself is exact, from RPC."));
  add(grid, totalCard("total-hidden", "Hidden by $0 pricing",
    money(s.hidden_estimate_usd),
    s.hidden_count
      ? `${s.hidden_count} counted token${s.hidden_count === 1 ? "" : "s"} your wallet prices at $0, worth ${money(s.hidden_gross_usd)} at pool spot. Estimate shown, before fees.`
      : "Nothing counted was hiding behind $0 pricing this time."));
  add(grid, totalCard("total-trap", "Trap spot value, excluded",
    money(s.trap_gross_usd),
    s.counts.Trap
      ? `${s.counts.Trap} token${s.counts.Trap === 1 ? "" : "s"} Attic refuses to count${s.trap_unpriced_count ? `, ${s.trap_unpriced_count} of them unpriced` : ""}. This is the number a flattering tracker would have added.`
      : "No traps found. A tidy attic, or a lucky one."));
  add(grid, totalCard("total-rent", "Rent in empty accounts",
    s.rent.usd !== null ? money(s.rent.usd) : `${formatAmount(s.rent.sol)} SOL`,
    `${formatAmount(s.rent.sol)} SOL locked as rent across ${formatAmount(s.rent.accounts)} empty token accounts. Information only — reclaiming it means signing in your own wallet.`));
  add(root, grid);

  if (state.partial) {
    add(root, el("p", "partial-banner",
      "This is a partial read — the notes below say exactly what could not be fetched, whether that is a whole token program or price and holder checks. Verdicts lean cautious and the total is a floor, not a ceiling."));
  }

  if (!isLive && wallet.address) {
    const row = el("div", "refresh-row");
    const refresh = el("button", "tool-button", "Refresh this wallet live");
    refresh.type = "button";
    refresh.addEventListener("click", () => {
      $("address").value = wallet.address;
      runLive(wallet.address);
    });
    add(row, refresh, el("p", null, "Balances move. The snapshot above is labelled with its moment; a live read asks the chain again."));
    add(root, row);
  }

  // Toolbar: verdict filters, currency, sharing
  const toolbar = el("div", "toolbar");
  const filters = el("div", "filters");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Filter tokens by verdict");
  for (const name of ["All", ...VERDICTS]) {
    const count = name === "All" ? s.items.length : s.counts[name];
    const button = el("button", "filter", name);
    button.type = "button";
    button.id = `filter-${name.toLowerCase()}`;
    button.setAttribute("aria-pressed", String(state.filter === name));
    if (count === 0 && name !== "All") button.disabled = true;
    add(button, el("span", "count", count));
    button.addEventListener("click", () => {
      state.filter = name;
      renderWallet({ focusId: button.id });
    });
    add(filters, button);
  }
  add(toolbar, filters);

  const side = el("div", "toolbar-side");
  const toggle = el("div", "currency-toggle");
  toggle.setAttribute("role", "group");
  toggle.setAttribute("aria-label", "Currency");
  for (const [code, label] of [["USD", "USD"], ["IDR", "Rp"]]) {
    const button = el("button", null, label);
    button.type = "button";
    button.id = `currency-${code.toLowerCase()}`;
    button.setAttribute("aria-pressed", String(state.currency === code));
    if (code === "IDR" && !rate()) {
      button.disabled = true;
      button.title = "Rupiah rate unavailable this read";
    }
    button.addEventListener("click", () => {
      state.currency = code;
      renderWallet({ focusId: button.id });
    });
    add(toggle, button);
  }
  add(side, toggle);
  const copySummary = el("button", "tool-button", "Copy summary");
  copySummary.type = "button";
  copySummary.addEventListener("click", () => copyText(summaryText(), copySummary, "Copied"));
  const cardButton = el("button", "tool-button", "Download share card");
  cardButton.type = "button";
  cardButton.addEventListener("click", downloadShareCard);
  add(side, copySummary, cardButton);
  add(toolbar, side);
  add(root, toolbar);

  // Shelves
  const shown = state.filter === "All" ? VERDICTS : [state.filter];
  let anyCards = false;
  for (const verdict of shown) {
    const items = s.items
      .filter((i) => i.verdict === verdict)
      .sort((a, b) => (b.gross_usd ?? -1) - (a.gross_usd ?? -1) || (num(b.token.amount) ?? 0) - (num(a.token.amount) ?? 0));
    if (!items.length) continue;
    anyCards = true;
    const shelf = el("section", `shelf shelf-${verdict.toLowerCase()}`);
    shelf.setAttribute("aria-label", `${verdict} tokens`);
    const head = el("div", "shelf-head");
    add(head, el("h3", null, verdict),
      el("span", "shelf-count", `${items.length} token${items.length === 1 ? "" : "s"}`),
      el("p", "shelf-blurb", SHELF_BLURBS[verdict]));
    add(shelf, head);
    const cards = el("div", "cards");
    for (const item of items) add(cards, tokenCard(item));
    add(shelf, cards);
    add(root, shelf);
  }
  if (!anyCards) {
    add(root, el("p", "empty-shelf",
      "No nonzero tokens were classified in this wallet. Either it is genuinely empty, or everything in it is native SOL and empty accounts — both are shown above, exactly as found."));
  }

  // Notes & sources
  if (wallet.notes?.length || wallet.sources?.length) {
    const notes = el("section", "notes");
    add(notes, el("h3", null, "Notes on this read"));
    const list = el("ul");
    for (const note of wallet.notes ?? []) add(list, el("li", null, note));
    add(notes, list);
    const sourceParts = [];
    if (wallet.sources?.length) sourceParts.push(`Sources: ${wallet.sources.join(" · ")}.`);
    if (wallet.sol?.fx_updated_at) sourceParts.push(`SOL and rupiah rates as of ${formatTime(wallet.sol.fx_updated_at)}.`);
    if (rate()) sourceParts.push(`Rate used: ${formatIdr(rate())} per $1, derived through USDC in the same CoinGecko answer.`);
    if (sourceParts.length) add(notes, el("p", "sources", sourceParts.join(" ")));
    add(root, notes);
  }

  if (focusId) $(focusId)?.focus();
}

// --- sharing ----------------------------------------------------------------------

function summaryText() {
  const { wallet, summary: s } = state;
  const lines = [
    `Attic — ${wallet.label || "a Solana wallet"} (${shortAddress(wallet.address ?? "", 6, 6)})`,
    `${wallet.mode === "live" ? "Live read" : "Snapshot"} ${formatTime(wallet.generated_at) ?? ""}`.trim(),
    s.careful_total_usd !== null
      ? `Careful total: ${formatUsd(s.careful_total_usd)}${rate() ? ` (≈ ${formatIdr(toIdr(s.careful_total_usd, rate()))})` : ""} — native SOL + Treasure/Dust pool estimates, before fees, not a quote.`
      : `Counted tokens: ${formatUsd(s.token_estimate_usd)} (SOL price unavailable).`,
    `Hidden behind $0 wallet pricing: ${formatUsd(s.hidden_estimate_usd)} across ${s.hidden_count} counted tokens.`,
    `Trap spot value excluded: ${formatUsd(s.trap_gross_usd)}.`,
    ...(s.unchecked_count ? [`Unchecked spot value held out: ${formatUsd(s.unchecked_gross_usd)} (holder checks never answered).`] : []),
    `Verdicts: ${s.counts.Treasure} Treasure · ${s.counts.Dust} Dust · ${s.counts.Trap} Trap${s.counts.Unchecked ? ` · ${s.counts.Unchecked} Unchecked` : ""} · ${s.counts.Ghost} Ghost.`,
    `Rent in ${s.rent.accounts} empty accounts: ${formatAmount(s.rent.sol)} SOL (information only).`,
    "Read-only. No wallet connection, no signing. Data: CoinGecko / GeckoTerminal, Solana JSON-RPC.",
  ];
  return lines.join("\n");
}

function downloadShareCard() {
  const { wallet, summary: s } = state;
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const bg = ctx.createLinearGradient(0, 0, 0, 630);
  bg.addColorStop(0, "#2a1a45");
  bg.addColorStop(1, "#150d24");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 630);

  // Round window and its light.
  const glow = ctx.createRadialGradient(1010, 130, 10, 1010, 130, 300);
  glow.addColorStop(0, "rgba(255,213,138,.85)");
  glow.addColorStop(1, "rgba(255,213,138,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(680, 0, 520, 460);
  ctx.beginPath();
  ctx.arc(1010, 130, 82, 0, Math.PI * 2);
  ctx.fillStyle = "#f6c26a";
  ctx.fill();
  ctx.lineWidth = 14;
  ctx.strokeStyle = "#331c36";
  ctx.stroke();
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(1010, 48); ctx.lineTo(1010, 212);
  ctx.moveTo(928, 130); ctx.lineTo(1092, 130);
  ctx.stroke();

  // Roof beams.
  ctx.strokeStyle = "rgba(84,48,74,.9)";
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.moveTo(-20, 190); ctx.lineTo(600, 24); ctx.lineTo(1220, 190);
  ctx.stroke();

  ctx.fillStyle = "#ffd58a";
  ctx.font = "700 34px Georgia, serif";
  ctx.fillText("Attic", 72, 108);
  ctx.fillStyle = "rgba(248,236,212,.75)";
  ctx.font = "400 25px system-ui, sans-serif";
  ctx.fillText(sanitizeText(wallet.label || "A Solana wallet, read carefully", 58), 72, 158);

  const careful = s.careful_total_usd;
  ctx.fillStyle = "#2dd4bf";
  ctx.font = "800 21px system-ui, sans-serif";
  ctx.fillText(careful !== null ? "CAREFUL TOTAL — WHAT DESERVES COUNTING" : "COUNTED TOKENS", 72, 238);
  ctx.fillStyle = "#f8ecd4";
  ctx.font = "700 104px Georgia, serif";
  ctx.fillText(formatUsd(careful !== null ? careful : s.token_estimate_usd), 68, 348);
  if (rate()) {
    ctx.fillStyle = "rgba(248,236,212,.8)";
    ctx.font = "700 34px Georgia, serif";
    ctx.fillText(`≈ ${formatIdr(toIdr(careful !== null ? careful : s.token_estimate_usd, rate()))}`, 72, 402);
  }

  const rows = [
    ["#2dd4bf", `Hidden behind $0 wallet pricing: ${formatUsd(s.hidden_estimate_usd)}`],
    ["#f26d5b", `Trap spot value excluded: ${formatUsd(s.trap_gross_usd)}`],
    ["#f8ecd4", `${s.counts.Treasure} Treasure · ${s.counts.Dust} Dust · ${s.counts.Trap} Trap${s.counts.Unchecked ? ` · ${s.counts.Unchecked} Unchecked` : ""} · ${s.counts.Ghost} Ghost`],
  ];
  ctx.font = "600 28px system-ui, sans-serif";
  rows.forEach(([color, text], i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(84, 462 + i * 44, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f8ecd4";
    ctx.fillText(text, 108, 472 + i * 44);
  });

  ctx.fillStyle = "rgba(248,236,212,.55)";
  ctx.font = "400 20px system-ui, sans-serif";
  ctx.fillText(
    `${wallet.mode === "live" ? "Live read" : "Snapshot"} · ${shortAddress(wallet.address ?? "", 6, 6)} · estimates before fees, not a quote · read-only, no wallet connection`,
    72, 592,
  );

  canvas.toBlob((blob) => {
    if (!blob) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "attic-share-card.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }, "image/png");
}

// --- incinerator --------------------------------------------------------------------

function renderIncinerator(data) {
  const root = $("incinerator");
  root.replaceChildren();
  root.hidden = false;
  const panel = el("div", "incinerator-panel");
  add(root, panel);

  if (!data) {
    add(panel,
      el("p", "eyebrow", "Solana's attic"),
      el("h2", null, "The incinerator snapshot is not in this build yet"),
      el("p", "lede",
        "Attic will not improvise numbers for a wallet with tens of thousands of token accounts. When the snapshot file ships with the page, this section shows its scale, its coverage limits, and curated examples — until then, the charity wallet above is the real thing, fully classified."));
    return;
  }

  add(panel, el("p", "eyebrow", "Snapshot · the chain's lost-property office"));
  add(panel, el("h2", null, sanitizeText(data.label, 90) || "Solana's attic"));
  add(panel, el("p", "lede",
    "The incinerator is the address Solana users send unwanted tokens to — spam, dead launches, mistakes, and occasionally something with a live pool still attached. It is the whole Attic argument at chain scale: a mountain of $0, with real money and real traps mixed through it."));

  const meta = el("div", "wallet-meta");
  add(meta, el("span", "chip mode-badge", "Snapshot"));
  if (data.address) {
    const chip = el("span", "chip mono", shortAddress(data.address, 8, 8));
    add(chip, copyButton("Copy", () => data.address, "Copy incinerator address"));
    add(meta, chip);
  }
  const when = formatTime(data.generated_at);
  if (when) add(meta, el("span", "chip", `Taken ${when}`));
  add(panel, meta);

  const accounts = data.accounts ?? {};
  const coverage = data.coverage ?? {};
  const scale = el("div", "scale-grid");
  const scaleCard = (label, value, sub) => {
    const card = el("div", "scale-card");
    add(card, el("p", "total-label", label), el("p", "total-value", value));
    if (sub) add(card, el("p", "total-sub", sub));
    return card;
  };
  if (num(accounts.total) !== null) add(scale, scaleCard("Token accounts", formatAmount(accounts.total), "Everything ever thrown in and not yet swept away."));
  if (num(accounts.nonzero) !== null) add(scale, scaleCard("Still holding something", formatAmount(accounts.nonzero), num(accounts.empty) !== null ? `${formatAmount(accounts.empty)} sit empty.` : null));
  if (num(coverage.mints_total) !== null) add(scale, scaleCard("Distinct mints", formatAmount(coverage.mints_total), null));
  if (num(coverage.mints_classified) !== null) add(scale, scaleCard("Classified here", formatAmount(coverage.mints_classified), "Judged by the same rules as any wallet above."));
  add(panel, scale);

  const coverageParts = [];
  if (coverage.complete === false) {
    coverageParts.push("Coverage is deliberately incomplete, and labelled so:");
  } else if (coverage.complete === true) {
    coverageParts.push("Coverage:");
  }
  if (num(coverage.mints_checked) !== null && num(coverage.mints_total) !== null) {
    coverageParts.push(`${formatAmount(coverage.mints_checked)} of ${formatAmount(coverage.mints_total)} mints checked`);
  }
  if (num(coverage.unclassified)) {
    coverageParts.push(`${formatAmount(coverage.unclassified)} left unclassified rather than guessed at`);
  }
  let coverageText = coverageParts.join(" ");
  if (coverage.method) coverageText += `${coverageText ? ". " : ""}${sanitizeText(coverage.method, 1200)}`;
  if (coverageText) add(panel, el("p", "coverage", coverageText.endsWith(".") ? coverageText : `${coverageText}.`));

  const verdicts = data.verdicts ?? {};
  const snapshotVerdicts = VERDICTS.filter((v) => num(verdicts[v]) !== null);
  const verdictTotal = snapshotVerdicts.reduce((acc, v) => acc + (num(verdicts[v]) ?? 0), 0);
  if (verdictTotal > 0) {
    const bar = el("div", "verdict-bar");
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label",
      VERDICTS.map((v) => `${v} ${formatAmount(verdicts[v] ?? 0)}`).join(", "));
    for (const verdict of snapshotVerdicts) {
      const share = ((num(verdicts[verdict]) ?? 0) / verdictTotal) * 100;
      if (share <= 0) continue;
      const segment = el("span", `bar-${verdict.toLowerCase()}`);
      segment.style.width = `${share}%`;
      add(bar, segment);
    }
    add(panel, bar);
    const legend = el("div", "bar-legend");
    for (const verdict of snapshotVerdicts) {
      const item = el("span");
      add(item, el("b", `ink-${verdict.toLowerCase()}`, verdict),
        document.createTextNode(` ${formatAmount(verdicts[verdict] ?? 0)}`));
      add(legend, item);
    }
    add(panel, legend);
  }

  const totals = data.totals ?? {};
  const grid = el("div", "totals-grid");
  let hasTotals = false;
  // Estimates lead, never spot gross: at chain scale, spot arithmetic over
  // scam supply and puddle pools invents billions. The snapshot notes say
  // exactly what was and was not totalled.
  if (num(totals.treasure_estimate_active_24h_usd) !== null) {
    hasTotals = true;
    add(grid, totalCard("total-hidden", "Treasure that traded in 24h", formatUsd(totals.treasure_estimate_active_24h_usd),
      `Careful top-pool estimates for Treasure with real recent trades. Quiet Treasure brings the arithmetic upper bound to ${formatUsd(totals.treasure_estimate_usd)}, dominated by a few meme pools — none of it reachable either way.`));
  } else if (num(totals.treasure_estimate_usd) !== null) {
    hasTotals = true;
    add(grid, totalCard("total-hidden", "Treasure, careful estimate", formatUsd(totals.treasure_estimate_usd),
      "Top-pool CPMM estimates only, before fees — dominated by a few meme pools, and none of it reachable: that is what an incinerator means."));
  }
  if (num(totals.hidden_estimate_usd) !== null) {
    hasTotals = true;
    add(grid, totalCard("total-sol", "Hidden by $0 pricing, estimate", formatUsd(totals.hidden_estimate_usd),
      "Counted tokens wallet pricing cannot see, at pool-impact estimates. Mostly quiet pools, so this is an upper bound — the notes below name the domination."));
  }
  if (num(totals.dust_estimate_usd) !== null) {
    hasTotals = true;
    add(grid, totalCard("total-rent", "Dust, careful estimate", formatUsd(totals.dust_estimate_usd),
      "Crumbs at chain scale. Spot arithmetic would claim billions from puddle pools; Attic refuses to print that as money."));
  }
  if (num(verdicts.Trap) !== null) {
    hasTotals = true;
    add(grid, totalCard("total-trap", "Traps refused", formatAmount(verdicts.Trap),
      "Borrowed names, homoglyph stablecoins and concentrated silence. Their spot value is deliberately not totalled — scam supply makes that number meaningless."));
  }
  if (hasTotals) add(panel, grid);

  const examples = Array.isArray(data.examples) ? data.examples.filter((t) => t?.mint) : [];
  if (examples.length) {
    const shelf = el("section", "shelf");
    const head = el("div", "shelf-head");
    add(head, el("h3", null, "Pulled from the pile"),
      el("p", "shelf-blurb", "Curated examples, judged live in your browser by exactly the rules above. Abusive names stay hidden here too."));
    add(shelf, head);
    const cards = el("div", "cards");
    for (const token of examples) add(cards, tokenCard({ token, ...classifyToken(token) }));
    add(shelf, cards);
    add(panel, shelf);
  }

  const notes = Array.isArray(data.notes) ? data.notes.map((n) => sanitizeText(n, 500)).filter(Boolean) : [];
  if (notes.length) {
    const box = el("section", "notes");
    add(box, el("h3", null, "Notes on this snapshot"));
    const list = el("ul");
    for (const note of notes) add(list, el("li", null, note));
    add(box, list);
    add(panel, box);
  }
}

// --- flows ---------------------------------------------------------------------------

function showNotice(title, message, failures = []) {
  const notice = $("notice");
  notice.replaceChildren();
  notice.hidden = false;
  add(notice, el("h2", null, title), el("p", null, message));
  if (failures.length) {
    const list = el("ul", "failure-list");
    for (const failure of failures) {
      const item = el("li");
      add(item, el("strong", null, failure.label),
        document.createTextNode(` — ${failure.message}${failure.status ? ` (${failure.status})` : ""}`));
      add(list, item);
    }
    add(notice, list);
    add(notice, el("p", null,
      "Nothing below was changed by this failure. The snapshot presets still work, and your own RPC URL under Advanced usually fixes live reads."));
  }
}

function hideNotice() {
  $("notice").hidden = true;
  $("notice").replaceChildren();
}

function progressReporter() {
  const panel = $("progress");
  const list = $("progress-steps");
  list.replaceChildren();
  panel.hidden = false;
  let lastStep = null;
  return {
    report({ step, message }) {
      const current = list.querySelector(".current");
      if (current && step === lastStep) {
        current.textContent = message;
        return;
      }
      current?.classList.remove("current");
      add(list, el("li", "current", message));
      lastStep = step;
    },
    done() {
      panel.hidden = true;
      list.replaceChildren();
    },
  };
}

let liveRun = 0;

async function runLive(address) {
  const run = ++liveRun;
  const button = $("open-button");
  const error = $("form-error");
  error.hidden = true;
  hideNotice();
  button.disabled = true;
  button.textContent = "Climbing…";
  const progress = progressReporter();
  try {
    const result = await fetchLiveWallet(address, {
      rpcUrl: $("rpc-url").value.trim() || null, // session memory only, never stored
      onProgress: progress.report,
    });
    if (run !== liveRun) return;
    if (!result.ok) {
      if (result.failures?.length) {
        showNotice("No RPC would open this attic", result.error, result.failures);
        $("notice").scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        error.textContent = result.error;
        error.hidden = false;
        $("address").focus();
      }
      return;
    }
    state.wallet = adaptWallet(result.wallet);
    state.summary = summarizeWallet(state.wallet);
    state.partial = Boolean(result.partial);
    state.filter = "All";
    if (!rate()) state.currency = "USD";
    renderWallet();
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    if (run !== liveRun) return;
    showNotice("Something unexpected stopped the read",
      `${sanitizeText(err?.message ?? "Unknown error", 200)} Nothing was invented to fill the gap; try again, or open a snapshot preset.`);
  } finally {
    if (run === liveRun) {
      progress.done();
      button.disabled = false;
      button.textContent = "Open the attic";
    }
  }
}

async function loadJson(path) {
  // Versioned like every other local asset: a cached snapshot from an
  // older build must never be read by newer code.
  const response = await fetch(`${path}?v=${BUILD_VERSION}`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function openCharity({ scroll = false, quiet = false } = {}) {
  try {
    const data = await loadJson("data/charity-snapshot.json");
    state.wallet = adaptWallet(data);
    if (!state.wallet) throw new Error("Snapshot was not a wallet");
    state.summary = summarizeWallet(state.wallet);
    state.partial = false;
    state.filter = "All";
    if (!rate()) state.currency = "USD";
    hideNotice();
    renderWallet();
    if (scroll) $("results").scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  } catch {
    if (!quiet) {
      showNotice("That snapshot is not in this build",
        "The charity snapshot file could not be loaded from this page. A live read still works — paste any public Solana address above.");
    }
    return false;
  }
}

async function openIncinerator() {
  if (state.incinerator === undefined) {
    try {
      state.incinerator = await loadJson("data/incinerator-snapshot.json");
    } catch {
      state.incinerator = null;
    }
  }
  renderIncinerator(state.incinerator);
  $("incinerator").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("wallet-form").addEventListener("submit", (event) => {
  event.preventDefault();
  runLive($("address").value);
});
$("preset-charity").addEventListener("click", () => openCharity({ scroll: true }));
$("preset-incinerator").addEventListener("click", openIncinerator);

// Judges should see the product, not an empty form: the labelled charity
// snapshot opens first, with the input still right there above it.
openCharity({ quiet: true });
