import { mountHalftone } from "/halftone.js";

const view = document.getElementById("view");
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pct = (x, d = 1) => (x == null ? "–" : `${(x * 100).toFixed(d)}%`);
const cents = (x, d = 1) => (x == null ? "–" : `${(x * 100).toFixed(d)}¢`);
const usd = (x) => (x == null ? "–" : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(1)}K` : `$${x.toFixed(0)}`);
const money = (x) => (x == null ? "–" : x >= 100 ? `$${Math.round(x).toLocaleString("en-US")}` : `$${Number(x.toPrecision(4))}`);
const timeLeft = (days) => {
  if (days == null) return "–";
  const h = days * 24;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h`;
  return `${days.toFixed(days < 10 ? 1 : 0)} days`;
};
const dollars = (x) => (x == null ? "–" : `$${x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pts = (x, d = 1) => (x == null ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(d)} pts`);
const MODEL_TAG = { "price-path": "Price model", actuarial: "Order-book signals", "ai-read": "AI panel" };
const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`vernier:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`vernier:${k}`, JSON.stringify(v));
    } catch {}
  },
};

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

let summary = null;
async function refreshSummary() {
  try {
    summary = await api("/api/summary");
    $("#footToken").innerHTML = summary.token ? `<span class="mono">${esc(summary.token.ca)}</span>` : "Contract announced on X";
    const strip = $("#strip");
    if (strip) strip.innerHTML = stripItems(summary);
  } catch {}
  return summary;
}
setInterval(refreshSummary, 30_000);

/* ---------- shared pieces ---------- */

function scale(crowd, ours, side) {
  const a = Math.min(crowd, ours ?? crowd);
  const b = Math.max(crowd, ours ?? crowd);
  const cls = side === "YES" ? "yes" : side === "NO" ? "no" : "none";
  return `<div class="scale" aria-hidden="true"><div class="rail"></div>
    ${ours != null ? `<div class="gap ${cls}" style="left:${a * 100}%;width:${(b - a) * 100}%"></div>` : ""}
    <div class="mk crowd" style="left:${crowd * 100}%"></div>
    ${ours != null ? `<div class="mk ours" style="left:${ours * 100}%"></div>` : ""}
    <div class="ticks"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div></div>`;
}

function actionLine(r, minEdge = 0.02) {
  if (r.fair == null) return `<div class="action none">We don't price this one with a model. Use the AI read below for an independent estimate.</div>`;
  if (!r.side || r.edge < minEdge)
    return `<div class="action none"><b>No trade.</b> The difference from the market is smaller than the cost of trading (${cents(Math.max(0, r.edge ?? 0))} per share).</div>`;
  const cls = r.side === "YES" ? "yes" : "no";
  return `<div class="action ${cls}"><b>Buy ${r.side} at ${cents(r.entry)}.</b> We put ${r.side} at ${pct(r.winProb)}, so each $1 share is worth about <b>+${cents(r.edge)}</b> more than it costs.</div>`;
}

function fineBadge(f) {
  if (!f || f.level === "clear" || f.level === "low") return "";
  const cls = f.level === "high" ? "no" : f.level === "medium" ? "amber" : "";
  return `<span class="tag ${cls}" title="${esc(f.flags.map((x) => x.title).join(" · "))}">${f.flags.length} fine-print ${f.flags.length === 1 ? "note" : "notes"}</span>`;
}

function marketCard(r) {
  const tag = r.side && r.edge >= (summary?.minEdge ?? 0.02) ? `<span class="tag ${r.side === "YES" ? "yes" : "no"}">+${cents(r.edge)} on ${r.side}</span>` : `<span class="tag">Fairly priced</span>`;
  return `<a class="card" href="#/m/${encodeURIComponent(r.id)}">
    <div class="card-top"><span class="tag">${esc(r.inputs?.asset || r.domain?.label || "")} · ${MODEL_TAG[r.model] || "Model"}</span><span class="ct-r">${tag}${starBtn(r.id, r.yes)}</span></div>
    <p class="q">${esc(r.question)}</p>
    <div class="pair"><div><small>Market says</small><b>${pct(r.yes)}</b></div><div class="ours"><small>Vernier says</small><b>${pct(r.fair)}</b></div></div>
    ${scale(r.yes, r.fair, r.side)}
    ${actionLine(r, summary?.minEdge)}
    ${r.reason ? `<p class="reason">${esc(r.reason)}</p>` : ""}
    <div class="meta"><span>Closes in <b>${timeLeft(r.daysLeft)}</b></span><span>24h volume <b>${usd(r.volume24h)}</b></span><span>Buy/sell gap <b>${cents(r.spread)}</b></span>${fineBadge(r.fine)}</div>
  </a>`;
}

function setNav(name) {
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === name));
  document.body.classList.toggle("landing", name === "home");
  view.className = name === "home" ? "" : "wrap";
}
function loading(msg = "Loading live data…") {
  view.innerHTML = `<div class="loading">${esc(msg)}</div>`;
}
const title = (a, b) => `<span class="t1">${a}</span><span class="t2">${b}</span>`;
function errorBox(e) {
  return `<div class="err">${esc(e.message || e)}</div>`;
}

/* ---------- board ---------- */

async function viewBoard() {
  setNav("board");
  const s = summary || (await refreshSummary());
  const asset = store.get("asset", "ALL");
  const topic = store.get("topic", "all");
  const src = store.get("src", "all");
  const onlyGaps = store.get("onlyGaps", true);
  view.innerHTML = `
    <section class="head split">
      <div class="head-l">
      <p class="crumb">Price gaps</p>
      <h1>${s?.scannedAt ? title(`${s.gaps} Polymarket prices`, "are off by more than the cost to trade.") : title("Reading every", "live Polymarket price…")}</h1>
      <p class="lede">Crypto price markets are priced from the live coin price, its volatility and the time left. Every other topic gets the crowd price corrected by four order-book signals, each shown on the market page. When our odds beat the price you can buy at, it shows up here.</p>
      ${searchForm()}
      </div>
      <div class="stats">
        <div class="stat"><b>${s?.markets?.toLocaleString() ?? "–"}</b><span>live markets watched (sports excluded)</span></div>
        <div class="stat"><b>${s?.priceModeled ?? "–"} + ${s?.calibrated ?? "–"}</b><span>priced now: crypto price model + order-book signals</span></div>
        <a class="stat" href="#/ladders"><b>${s?.ladderBreaks ?? "–"}</b><span>ladder breaks: locked profit at today's prices</span></a>
        <a class="stat" href="#/record"><b>${s?.ledger?.forecasts ?? "–"}</b><span>forecasts on the public record</span></a>
      </div>
    </section>
    <div class="explain">
      <div><b>○&nbsp; Market says</b>The YES price on Polymarket, read as a probability. 34¢ means the crowd gives it 34%.</div>
      <div><b>◆&nbsp; Vernier says</b>Our probability: from the price model for crypto prices, from four order-book signals for everything else. Green bar when YES is cheap, red when NO is.</div>
      <div><b>Worth per share</b>Our probability minus the price you would pay right now, after crossing the buy/sell gap. We list it only when it is ${cents(s?.minEdge ?? 0.02, 0)} or more.</div>
    </div>
    <div class="toolbar" id="toolbar">
      ${[["all", "All topics"], ...(s?.domains || []).map((d) => [d.id, d.label])].map(([id, l]) => `<button class="chip ${id === topic ? "on" : ""}" data-topic="${id}">${esc(l)}</button>`).join("")}
      ${topic === "crypto" ? `<span class="tsep"></span>${["ALL", "BTC", "ETH", "SOL", "XRP", "DOGE"].map((a) => `<button class="chip sm ${a === asset ? "on" : ""}" data-asset="${a}">${a === "ALL" ? "All coins" : a}</button>`).join("")}` : ""}
      <span class="spacer"></span>
      <div class="seg mini" id="srcSeg" title="Which model priced the market">${[["all", "Any model"], ["price", "Price model"], ["actuarial", "Order-book"]].map(([id, l]) => `<button class="${id === src ? "on" : ""}" data-src="${id}">${l}</button>`).join("")}</div>
      <label class="toggle"><input type="checkbox" id="onlyGaps" ${onlyGaps ? "checked" : ""}/> Only show markets worth trading</label>
    </div>
    <div id="cards" class="grid"><div class="loading">Loading markets…</div></div>`;

  bindSearch();
  $("#toolbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-asset],[data-topic],[data-src]");
    if (!b) return;
    if (b.dataset.asset) store.set("asset", b.dataset.asset);
    if (b.dataset.topic) (store.set("topic", b.dataset.topic), store.set("asset", "ALL"));
    if (b.dataset.src) store.set("src", b.dataset.src);
    viewBoard();
  });
  $("#onlyGaps").addEventListener("change", (e) => {
    store.set("onlyGaps", e.target.checked);
    viewBoard();
  });

  try {
    let rows = await api(`/api/board?domain=${topic}&model=${src}&limit=200${onlyGaps ? "&gaps=1" : ""}`);
    if (topic === "crypto" && asset !== "ALL") rows = rows.filter((r) => r.inputs?.asset === asset);
    $("#cards").innerHTML = rows.length
      ? rows.slice(0, 60).map(marketCard).join("")
      : `<div class="empty" style="grid-column:1/-1">No market in this view is off by more than the trading cost right now. Untick the filter to see every priced market.</div>`;
  } catch (e) {
    $("#cards").innerHTML = errorBox(e);
  }
}

/* ---------- market detail ---------- */

async function viewMarket(query, isFind) {
  setNav("board");
  loading(isFind ? "Finding that market…" : "Reading the market…");
  let m;
  try {
    m = await api(`/api/market?${isFind ? "q" : "id"}=${encodeURIComponent(query)}`);
  } catch (e) {
    view.innerHTML = `<section class="head"><h1>Market not found</h1></section>${errorBox(e)}<p style="margin-top:16px"><a class="btn" href="#/board">Back to price gaps</a></p>`;
    return;
  }
  if (isFind) history.replaceState(null, "", `#/m/${m.id}`);
  const s = summary || (await refreshSummary());
  const i = m.inputs || {};
  const bankroll = store.get("bankroll", 1000);
  const why =
    m.model === "price-path"
      ? `<dl class="kv">
          <dt>${esc(i.asset)} price now (Coinbase)</dt><dd>${money(i.spot)}</dd>
          ${i.level ? `<dt>Target price in the question</dt><dd>${money(i.level)}</dd><dt>Distance from now</dt><dd>${((i.level / i.spot - 1) * 100).toFixed(1)}%</dd>` : ""}
          ${i.lo ? `<dt>Range in the question</dt><dd>${money(i.lo)} – ${money(i.hi)}</dd>` : ""}
          ${i.highSoFar ? `<dt>Highest since this market opened</dt><dd>${money(i.highSoFar)}</dd><dt>Lowest since this market opened</dt><dd>${money(i.lowSoFar)}</dd>` : ""}
          <dt>Yearly volatility used</dt><dd>${pct(i.sigma, 0)}</dd>
          <dt>· last 12 days / last 300 days</dt><dd>${pct(i.sigmaShort, 0)} / ${pct(i.sigmaLong, 0)}</dd>
          <dt>Time left</dt><dd>${timeLeft(i.yearsLeft * 365.25)}</dd>
        </dl>
        <p class="sub" style="margin-top:12px">${
          i.kind === "up" || i.kind === "down"
            ? "This market pays if the price touches the target at any moment before the deadline. We compute the chance of that touch from the current price and volatility, with extra weight on fast, violent moves."
            : "This market pays on where the price is at the deadline. We compute the chance of finishing on the right side from the current price and volatility, with extra weight on fast, violent moves."
        }</p>`
      : m.model === "actuarial" && m.factors
      ? waterfall(m)
      : `<p class="sub">Run the AI panel below: it searches the news, checks the base rate and reads the rules before giving a probability.</p>`;

  view.innerHTML = `
    <section class="head">
      <p class="crumb"><a href="#/board">← Price gaps</a><span>·</span><span>${esc(m.domain?.label || "")}</span></p>
      <h1 class="q-title">${esc(m.question)}</h1>
      <p class="sub">${esc(m.eventTitle)} · closes in ${timeLeft(m.daysLeft)} · <a href="${esc(m.url)}" target="_blank" rel="noopener" class="link">Open on Polymarket ↗</a></p>
      <div class="head-act">${starBtn(m.id, m.yes, true)}</div>
    </section>
    <div class="detail">
      <div>
        <div class="panel">
          <div class="big"><div><small>Market says</small><b>${pct(m.yes)}</b></div><div class="ours"><small>Vernier says</small><b>${pct(m.fair ?? m.ai?.probability)}</b></div></div>
          ${scale(m.yes, m.fair ?? m.ai?.probability ?? null, m.side)}
          ${actionLine(m, s?.minEdge)}
          <div class="meta"><span>Best buy (ask) <b>${cents(m.ask)}</b></span><span>Best sell (bid) <b>${cents(m.bid)}</b></span><span>24h move <b>${m.change1d >= 0 ? "+" : ""}${cents(m.change1d)}</b></span><span>24h volume <b>${usd(m.volume24h)}</b></span><span>Order book depth <b>${usd(m.liquidity)}</b></span></div>
        </div>
        <div class="panel" id="chartPanel"></div>
        <div class="panel"><h3>Why we get this number</h3>${m.reason ? `<p class="reason">${esc(m.reason)}</p>` : ""}${why}</div>
        <div class="panel" id="aiPanel"></div>
        <div class="panel" id="tradesPanel"><h3>Recent trades</h3><div class="loading">Loading trades…</div></div>
        <div class="panel"><h3>Fine print ${trapTag(m.trap)}</h3><p class="sub">Rule wording and book conditions that can change who gets paid or what you really pay. Quotes come straight from the market rules.</p>
          ${m.traps?.length ? `<div class="flags">${m.traps.map((t) => `<div class="flag ${t.severity}"><b>${esc(t.title)}</b><p>${esc(t.plain)}</p>${t.quote ? `<q>${esc(t.quote)}</q>` : ""}</div>`).join("")}</div>` : ""}
          ${m.fine.flags.length ? `<div class="flags">${m.fine.flags.map((f) => `<div class="flag ${f.level}"><b>${esc(f.title)}</b><p>${esc(f.plain)}</p><q>${esc(f.quote)}</q></div>`).join("")}</div>` : `<p class="sub">Nothing unusual in the rules.</p>`}
          <details style="margin-top:14px"><summary class="sub">Read the full rules</summary><pre class="rules">${esc(m.description)}</pre>${m.resolutionSource ? `<p class="src">Resolution source: ${esc(m.resolutionSource)}</p>` : ""}</details>
        </div>
      </div>
      <div>
        <div class="panel" id="bookPanel"></div>
        <div class="panel"><h3>How much to put in</h3><p class="sub">Quarter-Kelly: a conservative size that grows a bankroll when our odds are right, and caps any single bet at 10%. Holding several bets? Add this one to a slate.</p>
          <label class="field">Your bankroll (USD)<input id="bankroll" type="number" min="1" step="50" value="${bankroll}" inputmode="decimal"/></label>
          <div class="sizes" id="sizes"></div>
          <button class="btn" id="slateBtn" style="margin-top:14px"></button> <a class="link" href="#/slate" style="margin-left:8px">Open slate →</a>
        </div>
        <div class="panel" id="holdersPanel"><h3>Largest holders</h3><div class="loading">Loading holders…</div></div>
        ${m.ladder?.length ? `<div class="panel"><h3>Ladder break in this event</h3><p class="sub">A harder outcome here is priced above an easier one.</p>${m.ladder.slice(0, 3).map(ladderTrade).join("")}<a class="link" href="#/ladders">All ladder breaks →</a></div>` : ""}
        ${m.siblings?.length ? `<div class="panel"><h3>Other outcomes in this event</h3><p class="sub">Tap one to read it.</p>${m.siblings.map((x) => `<a class="sib" href="#/m/${x.id}"><span>${esc(x.label)}</span><span class="mono">${pct(x.yes)}</span></a>`).join("")}</div>` : ""}
      </div>
    </div>`;

  const renderSizes = () => {
    const b = Math.max(0, Number($("#bankroll").value) || 0);
    store.set("bankroll", b);
    const k = m.side && m.winProb && m.entry ? Math.min(0.1, Math.max(0, (m.winProb - m.entry) / (1 - m.entry)) * 0.25) : 0;
    const stake = b * k;
    $("#sizes").innerHTML = m.side && k > 0
      ? `<div><b>${usd(stake)}</b><small>stake on ${m.side} (${(k * 100).toFixed(1)}%)</small></div><div><b>${Math.floor(stake / m.entry).toLocaleString()}</b><small>shares at ${cents(m.entry)}</small></div><div><b>+${usd(stake * (m.winProb / m.entry - 1))}</b><small>expected profit</small></div>`
      : `<div style="grid-column:1/-1"><b>$0</b><small>No position: there is no gap worth paying the spread for.</small></div>`;
  };
  $("#bankroll").addEventListener("input", renderSizes);
  renderSizes();
  const slateLabel = () => ($("#slateBtn").textContent = slateIds().includes(m.id) ? "✓ In your slate (remove)" : "+ Add to slate");
  $("#slateBtn").addEventListener("click", () => (toggleSlate(m.id), slateLabel()));
  slateLabel();
  renderAi(m, s);
  mountChart(m);
  mountBook(m);
  mountTrades(m);
  mountHolders(m);
}

function renderAi(m, s) {
  const el = $("#aiPanel");
  const r = m.ai;
  if (r) {
    const pn = r.panel;
    const qc = r.quoteCheck;
    el.innerHTML = `<h3>AI panel <span class="tag ink">${pct(r.probability)} YES · ${esc(r.confidence)} confidence</span></h3>
      <div class="ai-out"><p class="reason">${esc(r.summary)}</p>
        ${pn ? `<div class="roles">
          <div class="role"><small>1 · Base-rate analyst</small><b>${esc(pn.baseRate.headline)}</b><p>${esc(pn.baseRate.analysis)}</p>${qc?.checks?.length ? `<ul class="quotes">${qc.checks.map((c) => `<li class="${c.verified ? "ok" : c.mode === "qualitative" ? "" : "bad"}">${c.verified ? "✓" : c.mode === "qualitative" ? "·" : "✕"} ${esc(c.quote)}</li>`).join("")}</ul>` : ""}</div>
          <div class="role"><small>2 · Trap devil</small><b>${esc(pn.trapDevil.headline)} <span class="tag ${pn.trapDevil.risk === "high" ? "no" : pn.trapDevil.risk === "medium" ? "amber" : ""}">${esc(pn.trapDevil.risk)} risk</span></b><p>${esc(pn.trapDevil.analysis)}</p></div>
          <div class="role"><small>3 · Chief forecaster</small><b>${pct(r.probability)} YES</b><p>${esc(pn.chief.thesis)}</p>${pn.chief.invalidation ? `<p class="sub"><b>Wrong if:</b> ${esc(pn.chief.invalidation)}</p>` : ""}</div>
        </div>` : ""}
        ${r.forYes.length ? `<b>For YES</b><ul>${r.forYes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.forNo.length ? `<b>For NO</b><ul>${r.forNo.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.ruleNotes.length ? `<b>Rules to watch</b><ul>${r.ruleNotes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.facts.length ? `<b>Facts used</b><ul>${r.facts.map((f) => `<li>${esc(f.claim)} ${f.source ? `<a class="src" href="${esc(f.source)}" target="_blank" rel="noopener">source ↗</a>` : ""}</li>`).join("")}</ul>` : ""}
        <p class="sub">Read ${ago(r.at)} by ${esc(r.model)}. ${qc?.total ? `${qc.verified} of ${qc.total} figures the analyst quoted match the live market data (${qc.integrity}%).` : r.priceCheck.checked ? `${r.priceCheck.checked - r.priceCheck.mismatched} of ${r.priceCheck.checked} market prices it quoted match the live data.` : ""}</p>
      </div>`;
    return;
  }
  if (!s?.ai) {
    el.innerHTML = `<h3>AI panel</h3><p class="sub">Three roles read the market in turn: a base-rate analyst, a trap devil for the fine print, and a chief forecaster who gives the final probability. Every figure they quote is checked against the live data. The two strongest gaps are read automatically each hour; details on the <a href="#/agents">$VERNIER page</a>.</p>`;
    return;
  }
  el.innerHTML = `<h3>AI panel</h3><p class="sub">Three roles read this market in turn: a base-rate analyst (news search, how often this happens), a trap devil (the fine print), and a chief forecaster who gives the final probability and what would prove it wrong. Takes about a minute.</p>
    <button class="btn dark" id="aiBtn">Run the AI panel</button> <span class="sub" id="aiMsg"></span>`;
  $("#aiBtn").addEventListener("click", async () => {
    const btn = $("#aiBtn");
    btn.disabled = true;
    $("#aiMsg").textContent = "Researching… this takes 30–90 seconds.";
    try {
      const out = await api("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: m.id, wallet: store.get("wallet", "") }) });
      m.ai = out.read;
      renderAi(m, s);
    } catch (e) {
      btn.disabled = false;
      $("#aiMsg").textContent = e.message;
    }
  });
}

function trapTag(t) {
  if (!t || !t.count) return `<span class="tag">Trap score 0</span>`;
  return `<span class="tag ${t.verdict === "high" ? "no" : t.verdict === "caution" ? "amber" : ""}" title="Each high trap adds 38, medium 22, low 10 (max 98)">Trap score ${t.score} · ${t.verdict === "high" ? "high dispute risk" : t.verdict === "caution" ? "read first" : "clean"}</span>`;
}

// Crowd price → four signals → our price, as a waterfall.
function waterfall(m) {
  let run = m.yes;
  const span = Math.max(0.02, ...m.factors.map((f) => Math.abs(f.value)), Math.abs(m.fair - m.yes));
  const bar = (v) => `<span class="wf-bar"><i class="${v >= 0 ? "up" : "down"}" style="${v >= 0 ? "left:50%" : `right:50%`};width:${(Math.abs(v) / span) * 50}%"></i></span>`;
  const rows = m.factors.map((f) => {
    run += f.value;
    return `<div class="wf-row ${Math.abs(f.value) < 0.0005 ? "zero" : ""}"><span class="wf-l"><b>${esc(f.label)}</b><small>${esc(f.plain)}</small></span>${bar(f.value)}<span class="mono">${pts(f.value)}</span></div>`;
  });
  const verdict = { buy_yes: "YES looks cheap", buy_no: "NO looks cheap", spread_trap: "The buy/sell gap eats the edge", efficient: "Fairly priced" }[m.verdict] || "";
  return `<div class="wf">
    <div class="wf-row total"><span class="wf-l"><b>Market price</b><small>Last YES price on Polymarket</small></span><span></span><span class="mono">${pct(m.yes)}</span></div>
    ${rows.join("")}
    <div class="wf-row total"><span class="wf-l"><b>Vernier price</b><small>${esc(verdict)} · confidence ${pct(m.confidence, 0)} (deeper book and tighter spread score higher)</small></span><span></span><span class="mono">${pct(m.fair)}</span></div>
  </div>
  <p class="sub" style="margin-top:12px">Each signal is capped so no single one can move the price far. We only call a trade when the total move is at least 2.2 points and still worth more than 1¢ a share after paying half the buy/sell gap.</p>`;
}

/* ---------- slate (several positions sized together) ---------- */

const slateIds = () => store.get("slate", []);
function toggleSlate(id) {
  const ids = slateIds();
  store.set("slate", ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-8));
}

async function viewSlate() {
  setNav("slate");
  const bankroll = store.get("bankroll", 1000);
  const cap = store.get("slateCap", 55);
  view.innerHTML = `
    <section class="head"><p class="crumb">Slate</p>
      <h1>${title("Several bets at once,", "sized so they can't sink you together.")}</h1>
      <p class="lede">Each pick gets a quarter-Kelly size. Picks on the same topic tend to win or lose together, so each is shrunk by one over the square root of how many share that topic. Then the whole slate is scaled down if it passes your cap, and the rest stays in cash.</p>
    </section>
    <div class="toolbar">
      <label class="field inline">Bankroll (USD)<input id="sBank" type="number" min="50" step="50" value="${bankroll}" inputmode="decimal"/></label>
      <label class="field inline">Most of the bankroll in play (%)<input id="sCap" type="number" min="10" max="90" step="5" value="${cap}" inputmode="decimal"/></label>
      <span class="spacer"></span>
      <span class="sub" id="sSrc"></span>
    </div>
    <div id="slateOut"><div class="loading">Sizing the slate…</div></div>`;
  const run = async () => {
    const b = Math.max(50, Number($("#sBank").value) || 1000);
    const c = Math.min(90, Math.max(10, Number($("#sCap").value) || 55));
    store.set("bankroll", b);
    store.set("slateCap", c);
    const ids = slateIds();
    $("#sSrc").innerHTML = ids.length ? `${ids.length} picks you added · <a class="link" href="#" id="sClear">clear</a>` : "Showing the 8 strongest live gaps, one per event. Add your own from any market page.";
    $("#sClear")?.addEventListener("click", (e) => (e.preventDefault(), store.set("slate", []), run()));
    try {
      const d = await api(`/api/slate?bankroll=${b}&cap=${c / 100}${ids.length ? `&ids=${ids.join(",")}` : ""}`);
      $("#slateOut").innerHTML = `
        <div class="stats four">
          <div class="stat"><b>${dollars(d.total)}</b><span>in play (${pct(d.totalPct)} of bankroll)</span></div>
          <div class="stat"><b>${dollars(d.reserve)}</b><span>kept in cash</span></div>
          <div class="stat"><b>+${dollars(d.expectedUsd)}</b><span>expected profit if our odds are right</span></div>
          <div class="stat"><b>${d.legs.length}</b><span>picks${d.capped ? " · scaled down to your cap" : ""}</span></div>
        </div>
        ${d.legs.length ? `<div class="ytable slate">
          <div class="yrow yh"><span>Market</span><span>Side</span><span>Entry</span><span>Win chance</span><span>Kelly ¼</span><span>Topic shrink</span><span>Final</span><span>Stake</span><span>Expected</span></div>
          ${d.legs.map((l) => `<a class="yrow" href="#/m/${l.id}"><span class="ym"><b>${esc(l.question)}</b><small>${esc(l.domain?.label || "")} · ${MODEL_TAG[l.model] || ""}</small></span>
            <span><span class="tag ${l.side === "YES" ? "yes" : "no"}">${l.side}</span></span><span class="mono">${cents(l.entry)}</span><span class="mono">${pct(l.winProb)}</span><span class="mono">${pct(l.rawPct, 2)}</span><span class="mono">×${l.haircut.toFixed(2)}</span><span class="mono">${pct(l.pct, 2)}</span><b class="mono">${dollars(l.usd)}</b><span class="mono up">+${dollars(l.expectedUsd)}</span></a>`).join("")}
        </div>` : `<div class="empty">No picks with an edge right now.</div>`}`;
    } catch (e) {
      $("#slateOut").innerHTML = errorBox(e);
    }
  };
  $("#sBank").addEventListener("change", run);
  $("#sCap").addEventListener("change", run);
  run();
}

/* ---------- outcome sums (NegRisk audit) ---------- */

async function viewNegRisk() {
  setNav("arb");
  loading();
  const mode = store.get("nrMode", "all");
  const rows = await api(`/api/negrisk?mode=${mode}&limit=60`).catch((e) => ({ error: e }));
  const label = { buy_set: ["Full set under $1", "yes"], mint_set: ["Bids add to more than $1", "yes"], overround: ["Adds to more than 100%", "amber"], underround: ["Adds to less than 100%", ""], open_overround: ["No room for new outcomes", "amber"], field_implied: ["Prices an unlisted outcome", ""], coherent: ["Adds up", ""] };
  view.innerHTML = `
    <section class="head"><p class="crumb">Outcome sums</p>
      <h1>${title("Every multi-outcome event,", "checked against $1.")}</h1>
      <p class="lede">Closed events list every possible result, so the prices must add to 100%. Open events can still add new names, so whatever is missing from 100% is the market's bet on someone not listed yet. Each card says what the gap means and what to do with it.</p>${arbTabs("negrisk")}
      <div class="seg mini" style="margin-top:12px" id="nrSeg">${[["all", "All events"], ["closed", "Closed list"], ["open", "Open list"]].map(([id, l]) => `<button class="${id === mode ? "on" : ""}" data-m="${id}">${l}</button>`).join("")}</div>
    </section>
    ${rows.error ? errorBox(rows.error) : `<div class="grid">${rows.map((b) => {
      const [t, c] = label[b.verdict] || label.coherent;
      return `<div class="card">
        <div class="card-top"><a href="${esc(b.url)}" target="_blank" rel="noopener" class="q" style="margin:0;text-decoration:none">${esc(b.eventTitle)} ↗</a><span class="tag ${c}">${t}</span></div>
        <div class="pair"><div><small>Outcomes add to</small><b>${pct(b.sumMid)}</b></div><div><small>${b.open ? "Left for unlisted" : "Cost of a full set"}</small><b>${b.open ? pct(b.field) : cents(b.sumAsk)}</b></div></div>
        <div class="action ${c === "yes" ? "yes" : "none"}">${esc(b.plain)}</div>
        <div class="legs">${b.legs.slice(0, 6).map((l) => `<div class="leg"><span>${esc(l.label)}</span><span class="bar"><i style="width:${Math.min(100, l.yes * 100)}%"></i></span><span class="mono">${pct(l.yes, 0)}${!b.open && Math.abs(l.skew) >= 0.005 ? ` <small class="${l.skew > 0 ? "up" : "down"}">→ ${pct(l.fairShare, 0)}</small>` : ""}</span></div>`).join("")}${b.legs.length > 6 ? `<p class="sub">+ ${b.outcomes - 6} more outcomes</p>` : ""}</div>
        <div class="meta"><span>Outcomes <b>${b.outcomes}</b></span><span>Sum of best bids <b>${cents(b.sumBid)}</b></span><span>24h volume <b>${usd(b.volume24h)}</b></span><span>${b.open ? "Open list" : "Closed list"}</span></div>
      </div>`;
    }).join("")}</div>`}`;
  $("#nrSeg")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-m]");
    if (b) (store.set("nrMode", b.dataset.m), viewNegRisk());
  });
}

/* ---------- trap radar ---------- */

async function viewTraps() {
  setNav("fineprint");
  loading();
  const rows = await api("/api/traps?limit=60").catch((e) => ({ error: e }));
  view.innerHTML = `
    <section class="head"><p class="crumb">Trap radar</p>
      <h1>${title("Busy markets ranked", "by how they can catch you out.")}</h1>
      <p class="lede">Each market gets a trap score from 0 to 98: a high-risk trap adds 38, medium 22, low 10. Traps cover the rules (announcement vs release, judgement calls, clock cutoffs, single-exchange candles, first print only) and the book (wide spread, thin depth, headline churn, long lock-up).</p>${fineTabs("traps")}
    </section>
    ${rows.error ? errorBox(rows.error) : `<div class="list">${rows.map((r) => `<div class="card">
      <div class="card-top"><a class="q" style="margin:0;text-decoration:none" href="#/m/${r.id}">${esc(r.question)}</a>${trapTag(r.trap)}</div>
      <div class="flags">${r.traps.map((t) => `<div class="flag ${t.severity}"><b>${esc(t.title)}</b><p>${esc(t.plain)}</p>${t.quote ? `<q>${esc(t.quote)}</q>` : ""}</div>`).join("")}</div>
      <div class="meta" style="margin-top:10px"><span>YES <b>${pct(r.yes)}</b></span><span>Vernier <b>${pct(r.fair)}</b></span><span>24h volume <b>${usd(r.volume24h)}</b></span><span>Depth <b>${usd(r.liquidity)}</b></span><span>Closes in <b>${timeLeft(r.daysLeft)}</b></span></div>
    </div>`).join("")}</div>`}`;
}
const fineTabs = (on) => `<div class="seg" style="margin-top:22px"><a href="#/fineprint" class="${on === "rules" ? "on" : ""}">Rule alerts</a><a href="#/traps" class="${on === "traps" ? "on" : ""}">Trap radar</a></div>`;

/* ---------- ladders ---------- */

function ladderTrade(b) {
  return `<div class="trade">
    <div class="leg-box">Buy <b>YES ${cents(b.easier.ask)}</b>${esc(b.easier.label)}</div><span class="op">+</span>
    <div class="leg-box">Buy <b>NO ${cents(1 - b.harder.bid)}</b>${esc(b.harder.label)}</div><span class="op">=</span>
    <div class="leg-box">Cost <b>${cents(b.cost)}</b>pays at least $1</div>
  </div>`;
}

async function viewLadders() {
  setNav("arb");
  loading();
  const rows = await api("/api/ladders").catch((e) => ({ error: e }));
  view.innerHTML = `
    <section class="head"><p class="crumb">Ladder breaks</p>
      <h1>${title("Harder priced above easier", "is a locked profit.")}</h1>
      <p class="lede">“Bitcoin reaches $100K” can only happen if “Bitcoin reaches $95K” happens too. So the harder one should never be priced higher. When it is, buying YES on the easier rung and NO on the harder rung costs less than $1 and pays at least $1 whatever happens.</p>${arbTabs("ladders")}
    </section>
    ${rows.error ? errorBox(rows.error) : rows.length ? `<div class="list">${rows.map((b) => `<div class="card">
        <div class="card-top"><a href="${esc(b.url)}" target="_blank" rel="noopener" class="q" style="margin:0;text-decoration:none">${esc(b.eventTitle)} ↗</a><span class="tag yes">+${cents(b.lockedProfit)} per pair</span></div>
        ${ladderTrade(b)}
        <div class="meta"><span>Return on cost <b>${pct(b.lockedProfit / b.cost)}</b></span><span>Smaller side's book depth <b>${usd(b.size)}</b></span><span>Easier rung YES <b>${pct(b.easier.yes)}</b></span><span>Harder rung YES <b>${pct(b.harder.yes)}</b></span></div>
      </div>`).join("")}</div>` : `<div class="empty">Every ladder is in order right now. Breaks usually appear right after big price moves; this page refreshes every 3 minutes.</div>`}`;
}

/* ---------- baskets ---------- */

async function viewBaskets() {
  setNav("arb");
  loading();
  const rows = await api("/api/books").catch((e) => ({ error: e }));
  const label = { buy_all: ["Buy every outcome under $1", "yes"], sell_all: ["Outcome bids add to more than $1", "yes"], overpriced: ["Outcomes add to more than 100%", "amber"], underpriced: ["Outcomes add to less than 100%", ""], fair: ["Adds up to 100%", ""] };
  view.innerHTML = `
    <section class="head"><p class="crumb">Baskets</p>
      <h1>${title("Only one outcome can win,", "so the prices should add up to $1.")}</h1>
      <p class="lede">In a “who wins” style event, exactly one outcome pays $1. If buying every outcome costs less than $1, the basket is a profit. If the outcomes add up to well over 100%, the field as a whole is overpriced and NO on the long shots is usually the better side.</p>${arbTabs("baskets")}
    </section>
    ${rows.error ? errorBox(rows.error) : `<div class="grid">${rows.slice(0, 40).map((b) => {
      const [t, c] = label[b.verdict] || label.fair;
      return `<div class="card">
        <div class="card-top"><a href="${esc(b.url)}" target="_blank" rel="noopener" class="q" style="margin:0;text-decoration:none">${esc(b.eventTitle)} ↗</a><span class="tag ${c}">${t}</span></div>
        <div class="pair"><div><small>All outcomes at mid price</small><b>${pct(b.sumMid)}</b></div><div><small>${b.verdict === "sell_all" ? "Sum of best bids" : "Cost to buy every outcome"}</small><b>${b.verdict === "sell_all" ? cents(b.sumBid) : cents(b.sumAsk)}</b></div></div>
        ${b.verdict === "buy_all" ? `<div class="action yes"><b>+${cents(b.buyAllProfit)} per basket.</b> ${b.catchAll ? "A catch-all outcome is listed, so one leg always pays." : "Pays $1 when one of the listed outcomes happens; check the rules for the case where none does."}</div>` : ""}
        ${b.verdict === "sell_all" ? `<div class="action yes"><b>+${cents(b.sellAllProfit)} per basket</b> by buying NO on every outcome.</div>` : ""}
        <div class="legs">${b.legs.slice(0, 6).map((l) => `<div class="leg"><span>${esc(l.label)}</span><span class="bar"><i style="width:${Math.min(100, l.mid * 100)}%"></i></span><span class="mono">${pct(l.mid, 0)}</span></div>`).join("")}${b.legs.length > 6 ? `<p class="sub">+ ${b.legs.length - 6} more outcomes</p>` : ""}</div>
        <div class="meta"><span>Outcomes <b>${b.outcomes}</b></span><span>24h volume <b>${usd(b.volume24h)}</b></span>${b.complete ? "" : "<span>New outcomes can still be added</span>"}</div>
      </div>`;
    }).join("")}</div>`}`;
}

/* ---------- fine print ---------- */

async function viewFine() {
  setNav("fineprint");
  loading();
  const rows = await api("/api/fineprint").catch((e) => ({ error: e }));
  view.innerHTML = `
    <section class="head"><p class="crumb">Fine print</p>
      <h1>${title("The headline is not the rule.", "The rules decide who gets paid.")}</h1>
      <p class="lede">Busy markets whose wording or oracle status can surprise traders: announcements that may or may not count, first-release numbers, disputed results and late clarifications. Red means read the rules before trading.</p>${fineTabs("rules")}
    </section>
    ${rows.error ? errorBox(rows.error) : `<div class="list">${rows.slice(0, 50).map((f) => `<div class="card">
      <div class="card-top"><a class="q" style="margin:0;text-decoration:none" href="#/m/${f.id}">${esc(f.question)}</a><span class="tag ${f.level === "high" ? "no" : f.level === "medium" ? "amber" : ""}">${f.level === "high" ? "Read before trading" : f.level === "medium" ? "Worth a look" : "Minor"}</span></div>
      <div class="flags">${f.flags.map((x) => `<div class="flag ${x.level}"><b>${esc(x.title)}</b><p>${esc(x.plain)}</p><q>${esc(x.quote)}</q></div>`).join("")}</div>
      <div class="meta" style="margin-top:10px"><span>YES <b>${pct(f.yes)}</b></span><span>24h volume <b>${usd(f.volume24h)}</b></span><span>Closes in <b>${timeLeft(f.daysLeft)}</b></span></div>
    </div>`).join("")}</div>`}`;
}

/* ---------- record ---------- */

function calibrationChart(buckets) {
  const W = 520, H = 300, P = 40;
  const x = (v) => P + v * (W - P - 14);
  const y = (v) => H - P - v * (H - P - 14);
  const pts = buckets.filter((b) => b.n);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Calibration: forecast probability against how often it happened">
    ${[0, 0.25, 0.5, 0.75, 1].map((v) => `<line x1="${x(0)}" x2="${x(1)}" y1="${y(v)}" y2="${y(v)}" stroke="#f4f4f5"/><text x="${P - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#8e8e93" font-family="Geist Mono">${v * 100}%</text><text x="${x(v)}" y="${H - P + 18}" text-anchor="middle" font-size="11" fill="#8e8e93" font-family="Geist Mono">${v * 100}%</text>`).join("")}
    <line x1="${x(0)}" y1="${y(0)}" x2="${x(1)}" y2="${y(1)}" stroke="#d4d4d8" stroke-dasharray="4 4"/>
    ${pts.length > 1 ? `<polyline fill="none" stroke="#0a0a0a" stroke-width="2" points="${pts.map((b) => `${x(b.avgForecast)},${y(b.hitRate)}`).join(" ")}"/>` : ""}
    ${pts.map((b) => `<circle cx="${x(b.avgForecast)}" cy="${y(b.hitRate)}" r="${Math.min(12, 3 + Math.sqrt(b.n))}" fill="#0a0a0a" fill-opacity="0.85"><title>${b.n} forecasts around ${pct(b.avgForecast, 0)} → happened ${pct(b.hitRate, 0)}</title></circle>`).join("")}
    <text x="${x(0.5)}" y="${H - 4}" text-anchor="middle" font-size="12" fill="#3f3f46">What we said</text>
    <text transform="translate(12 ${y(0.5)}) rotate(-90)" text-anchor="middle" font-size="12" fill="#3f3f46">What happened</text>
  </svg>`;
}

async function viewRecord() {
  setNav("record");
  loading();
  const [rec, seals] = await Promise.all([api("/api/record"), api("/api/seals?limit=24")]).catch((e) => [{ error: e }, []]);
  if (rec.error) return (view.innerHTML = errorBox(rec.error));
  const f = (v) => (v == null ? "–" : v.toFixed(4));
  view.innerHTML = `
    <section class="head"><p class="crumb">Track record</p>
      <h1>${title("Sealed before the result,", "scored after it.")}</h1>
      <p class="lede">Each hour we hash all live forecasts into one fingerprint (a Merkle root). When a market settles, the last forecast made at least an hour before close is scored against the outcome and against the market price at that same moment.</p>
    </section>
    <div class="stats brier">
      <div class="stat"><b>${rec.settled}</b><span>settled forecasts scored (${rec.pending} still open)</span></div>
      <div class="stat"><b>${f(rec.modelBrier)}</b><span>Vernier Brier score (lower is better)</span></div>
      <div class="stat"><b>${f(rec.crowdBrier)}</b><span>Market price Brier score, same moments</span></div>
      <div class="stat"><b>${rec.disagreements ? `${rec.disagreementsWon}/${rec.disagreements}` : "–"}</b><span>times we were closer when we disagreed by 3+ points</span></div>
    </div>
    <div class="detail">
      <div class="panel chart"><h3>Calibration</h3><p class="sub">Dots on the dashed line mean that when we say 30%, it happens about 30% of the time. Dot size shows how many forecasts sit in that bucket.</p>${rec.settled ? calibrationChart(rec.buckets) : `<div class="empty">Scores appear as soon as the first sealed markets settle. Daily crypto markets settle every day at noon ET.</div>`}</div>
      <div class="panel"><h3>Verify a seal in your browser</h3><p class="sub">Pick an hour and a forecast. Your browser re-hashes it and walks the proof up to the published root, without trusting our server.</p>
        <label class="field">Sealed hour<select id="sealHour">${seals.map((e) => `<option value="${e.hour}">${new Date(e.hour * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC · ${e.count} forecasts</option>`).join("")}</select></label>
        <label class="field">Forecast<select id="sealLeaf"></select></label>
        <div id="verifyOut" class="sub"></div>
        <p style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 0"><button class="btn dark" id="verifyBtn">Verify</button><button class="btn" id="tamperBtn" title="Changes the forecast by one point before hashing">Try a 1-point edit</button></p>
      </div>
    </div>
    <div class="sec"><h2>Recently settled</h2><span class="sub">Squared error: 0 is perfect, 1 is fully wrong.</span></div>
    ${rec.recent.length ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th class="r">Result</th><th class="r">Vernier</th><th class="r">Market</th><th class="r">Closer</th></tr></thead><tbody>${rec.recent.map((r) => `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.question)}</a></td><td class="r">${r.outcome ? "YES" : "NO"}</td><td class="r mono">${pct(r.fair)}</td><td class="r mono">${pct(r.crowd)}</td><td class="r ${r.modelErr < r.crowdErr ? "ok" : r.modelErr > r.crowdErr ? "bad" : ""}">${r.modelErr < r.crowdErr ? "Vernier" : r.modelErr > r.crowdErr ? "Market" : "Tie"}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No settled markets yet. ${rec.pending} forecasts are waiting for their result.</div>`}
    <div class="sec"><h2>Hourly seals</h2><span class="sub">Root = one fingerprint covering every forecast that hour.</span></div>
    <div class="panel">${seals.length ? seals.map((e) => `<div class="seal"><span class="mono" style="overflow:hidden;text-overflow:ellipsis">${e.root}</span><span class="mono">${e.count}</span><span class="sub">${new Date(e.hour * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC</span></div>`).join("") : `<p class="sub">First seal is written at the top of the next hour.</p>`}</div>`;

  let detail = null;
  const loadHour = async () => {
    const h = $("#sealHour").value;
    if (!h) return;
    detail = await api(`/api/seals/${h}`);
    $("#sealLeaf").innerHTML = detail.leaves.map((l, i) => `<option value="${i}">${esc(l.question.slice(0, 70))} · ${(l.fairBps / 100).toFixed(1)}%</option>`).join("");
    $("#verifyOut").textContent = "";
  };
  const verify = (tamper) => {
    const E = window.ethers;
    if (!E || !detail) return;
    const l = detail.leaves[Number($("#sealLeaf").value)];
    const fair = l.fairBps + (tamper ? 100 : 0);
    const inner = E.keccak256(E.AbiCoder.defaultAbiCoder().encode(["uint64", "bytes32", "uint16", "uint16"], [l.hour, l.conditionId, fair, l.crowdBps]));
    let h = E.keccak256(inner);
    const leafHash = h;
    for (const p of l.proof) h = BigInt(h) < BigInt(p) ? E.keccak256(E.concat([h, p])) : E.keccak256(E.concat([p, h]));
    const ok = h.toLowerCase() === detail.root.toLowerCase();
    $("#verifyOut").innerHTML = `<p>Forecast hashed: <b class="mono">${(fair / 100).toFixed(2)}% YES</b> vs market ${(l.crowdBps / 100).toFixed(2)}%</p>
      <p class="mono" style="word-break:break-all">leaf ${leafHash}<br>→ ${l.proof.length} proof steps → ${h}</p>
      <p class="${ok ? "ok" : "bad"}">${ok ? "✓ Matches the sealed root. This forecast was recorded exactly as shown." : "✗ Does not match the sealed root. Any edit, even one point, breaks the seal."}</p>`;
  };
  $("#sealHour")?.addEventListener("change", loadHour);
  $("#sealLeaf")?.addEventListener("change", () => ($("#verifyOut").textContent = ""));
  $("#verifyBtn")?.addEventListener("click", () => verify(false));
  $("#tamperBtn")?.addEventListener("click", () => verify(true));
  if (seals.length) loadHour();
}

/* ---------- agents ---------- */

async function viewAgents() {
  setNav("agents");
  const s = summary || (await refreshSummary());
  const origin = location.origin;
  const wallet = store.get("wallet", "");
  view.innerHTML = `
    <section class="head"><p class="crumb">Agents &amp; $VERNIER</p>
      <h1>${title("Plug the same reads", "into your own agent.")}</h1>
      <p class="lede">Everything on this site is available as an MCP server and a plain JSON API. No signup and no wallet connection.</p>
    </section>
    <div class="detail">
      <div>
        <div class="panel"><h3>MCP server</h3><p class="sub">Add this to Claude Code, Claude Desktop, Cursor or any MCP client.</p>
<pre class="code">{
  "mcpServers": {
    "vernier": { "url": "${origin}/mcp" }
  }
}</pre>
          <p class="sub">Claude Code, one line:</p><pre class="code">claude mcp add --transport http vernier ${origin}/mcp</pre>
          <dl class="kv" style="margin-top:12px">
            <dt><code>read_market</code></dt><dd>one market, fully priced</dd>
            <dt><code>list_price_gaps</code></dt><dd>model vs book, after costs</dd>
            <dt><code>list_ladder_breaks</code></dt><dd>locked-profit pairs</dd>
            <dt><code>list_book_sums</code></dt><dd>baskets off $1</dd>
            <dt><code>list_fine_print</code></dt><dd>rule and oracle flags</dd>
            <dt><code>ai_read</code></dt><dd>three-role AI panel</dd>
            <dt><code>list_outcome_sums</code></dt><dd>multi-outcome events vs $1</dd>
            <dt><code>list_traps</code></dt><dd>trap score 0–98</dd>
            <dt><code>kelly_slate</code></dt><dd>several bets sized together</dd>
            <dt><code>list_yield</code></dt><dd>near-certain outcomes, per year</dd>
            <dt><code>list_flow</code></dt><dd>large trades and movers</dd>
            <dt><code>fill_cost</code></dt><dd>live book walk for a size</dd>
            <dt><code>track_record</code></dt><dd>Brier vs market</dd>
            <dt><code>get_seal</code></dt><dd>hourly root + proofs</dd>
          </dl>
        </div>
        <div class="panel"><h3>Command line</h3><p class="sub">The same reads in a terminal, plus one command that adds Vernier to Claude Code, Claude Desktop and Cursor (your old config is backed up first).</p>
<pre class="code">curl -fsSL ${origin}/vernier.js -o vernier.js
VERNIER_URL=${origin} node vernier.js init
VERNIER_URL=${origin} node vernier.js scan "fed rate cut december"
VERNIER_URL=${origin} node vernier.js slate --bankroll 500</pre>
          <dl class="kv" style="margin-top:12px">
            <dt><code>scan</code></dt><dd>one market, with each signal</dd>
            <dt><code>gaps</code> · <code>arb</code> · <code>traps</code> · <code>yield</code></dt><dd>the boards</dd>
            <dt><code>slate</code></dt><dd>several bets sized together</dd>
            <dt><code>mcp</code></dt><dd>stdio bridge for any MCP client</dd>
          </dl>
          <p class="sub" style="margin-top:12px">Agents can also read <a class="link" href="/skill.md">skill.md</a> and <a class="link" href="/llms.txt">llms.txt</a>.</p>
        </div>
        <div class="panel"><h3>JSON API</h3><p class="sub">Same data, plain HTTP GET.</p>
<pre class="code">curl ${origin}/api/board?gaps=1
curl ${origin}/api/market?q=bitcoin+100k
curl ${origin}/api/yield
curl ${origin}/api/flow?min=5000
curl "${origin}/api/book?id=MARKET_ID"
curl ${origin}/api/ladders
curl ${origin}/api/books
curl ${origin}/api/negrisk
curl ${origin}/api/traps
curl "${origin}/api/slate?bankroll=1000"
curl ${origin}/api/fineprint
curl ${origin}/api/record
curl ${origin}/api/seals</pre></div>
      </div>
      <div>
        <div class="panel"><h3>$VERNIER holder tiers</h3><p class="sub">Holding $VERNIER raises your daily AI reads. We only read your balance; paste any address, nothing to sign.</p>
          <div class="tiers" id="tiers"></div>
          <form id="walletForm" style="margin-top:16px"><label class="field">Your Robinhood Chain address<input id="wallet" placeholder="0x…" value="${esc(wallet)}" autocomplete="off" spellcheck="false"/></label><button class="btn dark">Check my tier</button></form>
          <p id="tierOut" class="sub" style="margin-top:10px"></p>
        </div>
        <div class="panel" id="burnPanel"><h3>Burn pass</h3><p class="sub">Burn <b id="burnMin">100,000</b> $VERNIER to the dead address and paste the transaction here. The wallet that burned gets the top tier for 7 days; burning again adds 7 more. We read the transaction on Robinhood Chain, nothing to sign here.</p>
          <form id="burnForm"><label class="field">Burn transaction hash<input id="burnTx" placeholder="0x…" autocomplete="off" spellcheck="false"/></label><button class="btn dark">Claim pass</button></form>
          <p id="burnOut" class="sub" style="margin-top:10px"></p>
          <div id="burnList"></div>
        </div>
        <div class="panel"><h3>Token</h3><dl class="kv"><dt>Chain</dt><dd>Robinhood Chain (4663)</dd><dt>Contract</dt><dd>${s?.token ? `<span style="word-break:break-all">${esc(s.token.ca)}</span>` : "announced on X"}</dd><dt>AI reads</dt><dd>${s?.ai ? "live" : "opening soon"}</dd></dl></div>
      </div>
    </div>`;
  const tiersEl = $("#tiers");
  const showTier = (t) => {
    tiersEl.innerHTML = (t?.tiers || [{ id: "visitor", name: "Visitor", min: 0, aiPerDay: 3 }, { id: "reader", name: "Reader", min: 1e6, aiPerDay: 15 }, { id: "augur", name: "Augur", min: 5e6, aiPerDay: 60 }])
      .map((x) => `<div class="tier ${t?.id === x.id ? "on" : ""}"><small class="sub">${esc(x.name)}</small><b>${x.aiPerDay}/day</b><small class="sub">${x.min ? `hold ${(x.min / 1e6).toFixed(0)}M $VERNIER` : "everyone"}</small></div>`)
      .join("");
  };
  const check = async (addr) => {
    try {
      const t = await api(`/api/tier?wallet=${encodeURIComponent(addr)}`);
      showTier(t);
      $("#tierOut").textContent = t.wallet ? `${t.name}: ${Number(t.balance).toLocaleString()} $VERNIER · ${t.aiPerDay} AI reads per day.${t.pass ? ` Burn pass active until ${new Date(t.pass.expires).toLocaleString()}.` : ""}` : addr ? "That is not a valid 0x address." : "";
    } catch (e) {
      $("#tierOut").textContent = e.message;
    }
  };
  $("#walletForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const a = $("#wallet").value.trim();
    store.set("wallet", a);
    check(a);
  });
  check(wallet);
  const loadBurns = async () => {
    try {
      const b = await api("/api/burns");
      $("#burnMin").textContent = b.min.toLocaleString("en-US");
      $("#burnList").innerHTML = b.recent.length ? `<dl class="kv" style="margin-top:14px">${b.recent.slice(0, 6).map((x) => `<dt class="mono">${x.burner.slice(0, 6)}…${x.burner.slice(-4)}</dt><dd>${Math.round(x.amount).toLocaleString("en-US")} burned · ${ago(x.at)}</dd>`).join("")}</dl>` : "";
    } catch {}
  };
  $("#burnForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#burnOut").textContent = "Reading the transaction…";
    try {
      const r = await api("/api/burns", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx: $("#burnTx").value.trim() }) });
      $("#burnOut").textContent = `Pass active for ${r.burner.slice(0, 6)}…${r.burner.slice(-4)} until ${new Date(r.expires).toLocaleString()}.`;
      store.set("wallet", r.burner);
      check(r.burner);
      loadBurns();
    } catch (err) {
      $("#burnOut").textContent = err.message;
    }
  });
  loadBurns();
}

/* ---------- watchlist (per browser) ---------- */

const watchList = () => store.get("watch", {});
function isWatched(id) {
  return Boolean(watchList()[id]);
}
function toggleWatch(id, price) {
  const w = watchList();
  if (w[id]) delete w[id];
  else w[id] = { at: Date.now(), p: price ?? null };
  store.set("watch", w);
  updateWatchCount();
  return Boolean(w[id]);
}
function updateWatchCount() {
  const n = Object.keys(watchList()).length;
  const el = $("#watchCount");
  if (el) el.textContent = n ? String(n) : "";
}
const STAR = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
function starBtn(id, price, withLabel = false) {
  const on = isWatched(id);
  return `<button class="star ${on ? "on" : ""}" data-star="${esc(id)}" data-price="${price ?? ""}" aria-pressed="${on}" title="${on ? "Remove from watchlist" : "Add to watchlist"}">${STAR}${withLabel ? `<span>${on ? "Watching" : "Watch"}</span>` : ""}</button>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-star]");
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const on = toggleWatch(b.dataset.star, b.dataset.price === "" ? null : Number(b.dataset.price));
  b.classList.toggle("on", on);
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Remove from watchlist" : "Add to watchlist";
  const lbl = b.querySelector("span");
  if (lbl) lbl.textContent = on ? "Watching" : "Watch";
});

let pageTimer = null;
const clearPageTimer = () => pageTimer && (clearInterval(pageTimer), (pageTimer = null));
const sinceT = (t) => {
  const m = Math.max(0, (Date.now() / 1000 - t) / 60);
  return m < 1 ? "now" : m < 60 ? `${Math.round(m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
const profile = (w) => `https://polymarket.com/profile/${encodeURIComponent(w)}`;

/* ---------- price history chart ---------- */

function drawChart(el, pts, fair) {
  if (!pts.length) {
    el.innerHTML = `<div class="empty slim">No trades in this window yet.</div>`;
    return;
  }
  const W = Math.max(280, el.clientWidth), H = 220, padR = 44, padT = 12, padB = 24;
  const ps = pts.map((x) => x.p).concat(fair != null ? [fair] : []);
  let lo = Math.min(...ps), hi = Math.max(...ps);
  const span = Math.max(0.06, hi - lo);
  lo = Math.max(0, lo - span * 0.15);
  hi = Math.min(1, hi + span * 0.15);
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1;
  const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * (W - padR);
  const y = (p) => padT + (1 - (p - lo) / (hi - lo)) * (H - padT - padB);
  const line = pts.map((d, i) => `${i ? "L" : "M"}${x(d.t).toFixed(1)},${y(d.p).toFixed(1)}`).join("");
  const area = `${line}L${x(t1).toFixed(1)},${H - padB}L0,${H - padB}Z`;
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  const fmtT = (t) => {
    const d = new Date(t * 1000);
    return t1 - t0 < 2 * 86400 ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
  };
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="YES price over time">
    <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a0a0a" stop-opacity=".08"/><stop offset="1" stop-color="#0a0a0a" stop-opacity="0"/></linearGradient></defs>
    ${ticks.map((v) => `<line x1="0" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="#f1f1f3"/><text x="${W - padR + 8}" y="${y(v) + 4}" class="ax">${(v * 100).toFixed(0)}%</text>`).join("")}
    <path d="${area}" fill="url(#ag)"/>
    <path d="${line}" fill="none" stroke="#0a0a0a" stroke-width="1.5" stroke-linejoin="round"/>
    ${fair != null ? `<line x1="0" x2="${W - padR}" y1="${y(fair)}" y2="${y(fair)}" stroke="#0a0a0a" stroke-dasharray="3 4" stroke-opacity=".55"/><text x="4" y="${y(fair) - 6}" class="ax strong">◆ Vernier ${(fair * 100).toFixed(1)}%</text>` : ""}
    <text x="0" y="${H - 6}" class="ax">${fmtT(t0)}</text><text x="${W - padR}" y="${H - 6}" class="ax" text-anchor="end">${fmtT(t1)}</text>
    <g class="hover" style="display:none"><line y1="${padT}" y2="${H - padB}" stroke="#a1a1aa"/><circle r="3.5" fill="#0a0a0a"/></g>
  </svg><div class="tip" hidden></div>`;
  const svg = el.querySelector("svg"), g = svg.querySelector(".hover"), tip = el.querySelector(".tip");
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const t = t0 + (Math.min(W - padR, Math.max(0, px)) / (W - padR)) * (t1 - t0);
    let best = pts[0];
    for (const d of pts) if (Math.abs(d.t - t) < Math.abs(best.t - t)) best = d;
    g.style.display = "";
    g.querySelector("line").setAttribute("x1", x(best.t));
    g.querySelector("line").setAttribute("x2", x(best.t));
    g.querySelector("circle").setAttribute("cx", x(best.t));
    g.querySelector("circle").setAttribute("cy", y(best.p));
    tip.hidden = false;
    tip.textContent = `${new Date(best.t * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} · ${(best.p * 100).toFixed(1)}%`;
    tip.style.left = `${Math.min(r.width - 150, Math.max(0, (x(best.t) / W) * r.width - 70))}px`;
  };
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerleave", () => ((g.style.display = "none"), (tip.hidden = true)));
}

async function mountChart(m) {
  const el = $("#chartPanel");
  if (!el) return;
  const range = store.get("range", "1w");
  el.innerHTML = `<div class="panel-head"><h3>Price history</h3><div class="seg sm" id="rangeSeg">${["1d", "1w", "1m", "all"].map((r) => `<button data-range="${r}" class="${r === range ? "on" : ""}">${r === "all" ? "All" : r.toUpperCase()}</button>`).join("")}</div></div>
    <p class="sub" id="chartNote">YES price on Polymarket.${m.fair != null ? " The dashed line is Vernier's current probability." : ""}</p><div class="chart-box" id="chartBox"><div class="loading">Loading prices…</div></div>`;
  $("#rangeSeg").addEventListener("click", (e) => {
    const b = e.target.closest("[data-range]");
    if (!b) return;
    store.set("range", b.dataset.range);
    mountChart(m);
  });
  try {
    const pts = await api(`/api/history?id=${encodeURIComponent(m.id)}&range=${range}`);
    drawChart($("#chartBox"), pts, m.fair ?? m.ai?.probability ?? null);
    if (pts.length > 1) {
      const d = pts[pts.length - 1].p - pts[0].p;
      $("#chartNote").innerHTML = `YES moved <b class="mono ${d > 0 ? "up" : d < 0 ? "down" : ""}">${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)} pts</b> over this window, from ${pct(pts[0].p)} to ${pct(pts[pts.length - 1].p)}.${m.fair != null ? " Dashed line: Vernier now." : ""}`;
    }
  } catch (e) {
    $("#chartBox").innerHTML = errorBox(e);
  }
}

/* ---------- order book and fill cost ---------- */

function walkBook(levels, usd) {
  let spent = 0, shares = 0, worst = null;
  for (const l of levels) {
    if (spent >= usd - 1e-9) break;
    const take = Math.min(usd - spent, l.price * l.size);
    spent += take;
    shares += take / l.price;
    worst = l.price;
  }
  return { spent, shares, avg: shares ? spent / shares : null, worst, best: levels[0]?.price ?? null, full: spent >= usd - 0.01 };
}

async function mountBook(m) {
  const el = $("#bookPanel");
  if (!el) return;
  el.innerHTML = `<h3>Before you buy</h3><p class="sub">What an order really costs once it walks through the order book.</p><div class="loading">Reading the order book…</div>`;
  let bk;
  try {
    bk = await api(`/api/book?id=${encodeURIComponent(m.id)}`);
  } catch (e) {
    el.innerHTML = `<h3>Before you buy</h3>${errorBox(e)}`;
    return;
  }
  const yesLv = bk.asks;
  const noLv = bk.bids.map((b) => ({ price: 1 - b.price, size: b.size }));
  let side = m.side || "YES";
  let usdIn = store.get("fillUsd", 250);
  el.innerHTML = `<h3>Before you buy</h3><p class="sub">What an order really costs once it walks through the order book.</p>
    <div class="fill-in"><div class="seg" id="fillSide"><button data-side="YES">Buy YES</button><button data-side="NO">Buy NO</button></div>
      <label class="money"><span>$</span><input id="fillUsd" type="number" min="1" step="50" inputmode="decimal" value="${usdIn}" aria-label="Order size in USD"/></label></div>
    <div class="fill-out" id="fillOut"></div>
    <div class="depth" id="depth"></div>
    <p class="src" style="margin-top:10px">Live from the Polymarket order book · refreshed every 15 s</p>`;
  const render = () => {
    $("#fillSide").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.side === side));
    const lv = side === "YES" ? yesLv : noLv;
    const r = walkBook(lv, usdIn);
    const win = m.fair == null ? null : side === "YES" ? m.fair : 1 - m.fair;
    const edge = win != null && r.avg != null ? win - r.avg : null;
    const depthUsd = lv.reduce((s, l) => s + l.price * l.size, 0);
    $("#fillOut").innerHTML = r.avg == null
      ? `<div class="action none">Nobody is selling ${side} right now.</div>`
      : `<div class="fill-grid">
          <div><small>Average price</small><b>${cents(r.avg)}</b></div>
          <div><small>Shares</small><b>${Math.floor(r.shares).toLocaleString()}</b></div>
          <div><small>Price impact</small><b>${r.avg - r.best >= 0.0005 ? "+" + cents(r.avg - r.best) : "none"}</b></div>
          <div><small>Pays if right</small><b>${usd(r.shares)}</b></div>
        </div>
        ${m.ask != null && side === "YES" && Math.abs(r.best - m.ask) >= 0.02 ? `<p class="src" style="margin:-4px 0 10px">The book moved since the last scan (ask was ${cents(m.ask)}). These figures use the live book.</p>` : ""}
        ${!r.full ? `<div class="action no">The book runs out after ${usd(r.spent)}. Only ${usd(depthUsd)} of ${side} is offered in total.</div>` : ""}
        ${edge != null ? `<div class="action ${edge >= 0.02 ? (side === "YES" ? "yes" : "yes") : edge > 0 ? "none" : "no"}">${edge > 0 ? `After impact you still have <b>+${cents(edge)}</b> per share against Vernier's ${pct(win)}.` : `At this size the average price is above Vernier's ${pct(win)} for ${side}. Smaller orders keep more of the edge.`}</div>` : ""}`;
    // depth ladder: asks above, bids below
    const asks = yesLv.slice(0, 6).reverse(), bids = bk.bids.slice(0, 6);
    const maxUsd = Math.max(1, ...asks.concat(bids).map((l) => l.price * l.size));
    const row = (l, cls) => `<div class="lvl ${cls}"><span class="mono">${cents(l.price)}</span><span class="bar"><i style="width:${Math.max(2, ((l.price * l.size) / maxUsd) * 100)}%"></i></span><span class="mono">${usd(l.price * l.size)}</span></div>`;
    $("#depth").innerHTML = `<div class="lvl hd"><span>YES price</span><span></span><span>Size</span></div>${asks.map((l) => row(l, "ask")).join("")}
      <div class="mid"><span>Spread ${cents((yesLv[0]?.price ?? 0) - (bk.bids[0]?.price ?? 0))}</span><span>Sellers above · buyers below</span></div>${bids.map((l) => row(l, "bid")).join("")}`;
  };
  $("#fillSide").addEventListener("click", (e) => {
    const b = e.target.closest("[data-side]");
    if (b) (side = b.dataset.side), render();
  });
  $("#fillUsd").addEventListener("input", (e) => {
    usdIn = Math.max(0, Number(e.target.value) || 0);
    store.set("fillUsd", usdIn);
    render();
  });
  render();
}

/* ---------- trades and holders ---------- */

const tradeVerb = (t) => `${t.side === "BUY" ? "Bought" : "Sold"} ${esc(t.outcome)}`;
const leanCls = (t) => (t.lean > 0 ? "up" : "down");

async function mountTrades(m) {
  const el = $("#tradesPanel");
  if (!el) return;
  try {
    const rows = await api(`/api/trades?id=${encodeURIComponent(m.id)}`);
    const toYes = rows.filter((t) => (t.side === "BUY") === (t.outcomeIndex === 0)).reduce((s, t) => s + t.usd, 0);
    const toNo = rows.reduce((s, t) => s + t.usd, 0) - toYes;
    const tot = Math.max(1, toYes + toNo);
    el.innerHTML = `<h3>Recent trades</h3><p class="sub">The last ${rows.length} fills. Trades over $1,000 are in bold.</p>
      <div class="lean"><div class="lean-bar"><i style="width:${(toYes / tot) * 100}%"></i></div><div class="lean-lbl"><span>${usd(toYes)} toward ${esc(m.outcomes?.[0] || "Yes")}</span><span>${usd(toNo)} toward ${esc(m.outcomes?.[1] || "No")}</span></div></div>
      <div class="tlist">${rows.slice(0, 16).map((t) => `<div class="trow ${t.usd >= 1000 ? "big" : ""}"><span class="t-when">${sinceT(t.t)}</span><span class="t-what ${leanCls(t)}">${tradeVerb(t)}</span><span class="mono">${cents(t.price)}</span><span class="mono">${usd(t.usd)}</span><a href="${profile(t.wallet)}" target="_blank" rel="noopener" class="t-who">${esc(t.name)}</a></div>`).join("") || `<p class="sub">No trades yet.</p>`}</div>`;
  } catch (e) {
    el.innerHTML = `<h3>Recent trades</h3>${errorBox(e)}`;
  }
}

async function mountHolders(m) {
  const el = $("#holdersPanel");
  if (!el) return;
  try {
    const groups = await api(`/api/holders?id=${encodeURIComponent(m.id)}`);
    el.innerHTML = `<h3>Largest holders</h3><p class="sub">Shares held by the biggest wallets on each side. One share pays $1 if that side wins.</p>
      <div class="holders">${groups.map((g) => {
        const top = g.holders.slice(0, 5);
        const max = Math.max(1, ...top.map((h) => h.shares));
        return `<div><small>${esc(g.outcome)}</small>${top.map((h) => `<a class="hrow" href="${profile(h.wallet)}" target="_blank" rel="noopener"><span>${esc(h.name)}</span><span class="mono">${Math.round(h.shares).toLocaleString()}</span><i style="width:${(h.shares / max) * 100}%"></i></a>`).join("") || `<p class="sub">No holders yet.</p>`}</div>`;
      }).join("")}</div>`;
  } catch (e) {
    el.innerHTML = `<h3>Largest holders</h3>${errorBox(e)}`;
  }
}

/* ---------- yield ---------- */

async function viewYield() {
  setNav("yield");
  loading();
  let rows;
  try {
    rows = await api("/api/yield");
  } catch (e) {
    view.innerHTML = errorBox(e);
    return;
  }
  const f = Object.assign({ window: "month", min: 0.95, hideRisk: true }, store.get("yieldF2", {}));
  const WINDOWS = { today: [0, 1, "Today"], week: [1, 7, "Next 7 days"], month: [1, 31, "Next 31 days"], later: [31, 366, "Later"] };
  view.innerHTML = `
    <section class="head"><p class="crumb">Yield</p>
      <h1>${title("Near-certain outcomes,", "priced as a yield.")}</h1>
      <p class="lede">Buying the side that is almost sure to win at 95–99¢ and holding until it pays $1 works like a short bond. What matters is the return per year and what could still go wrong in the rules.</p>
    </section>
    <div class="explain">
      <div><b>Return</b>What you make if it resolves your way: $1 minus the price, divided by the price.</div>
      <div><b>Per year</b>The same return scaled to a year, so a 1% gain in 3 days compares fairly with 5% in 3 months.</div>
      <div><b>Check</b>Rule alerts and oracle disputes are the real risk. Where we model the market, we also show whether our odds agree.</div>
    </div>
    <div class="toolbar" id="yTools">
      <span class="tl">Pays out</span>${Object.entries(WINDOWS).map(([k, [, , l]]) => `<button class="chip ${f.window === k ? "on" : ""}" data-within="${k}">${l}</button>`).join("")}
      <span class="tl" style="margin-left:14px">Price from</span>${[0.9, 0.95, 0.98].map((p) => `<button class="chip ${f.min === p ? "on" : ""}" data-min="${p}">${p * 100}¢</button>`).join("")}
      <span class="spacer"></span>
      <label class="toggle"><input type="checkbox" id="hideRisk" ${f.hideRisk ? "checked" : ""}/> Hide markets with rule alerts</label>
    </div>
    <div id="yList"></div>`;
  const render = () => {
    const [lo, hi] = WINDOWS[f.window] || WINDOWS.month;
    const sameDay = f.window === "today";
    const list = rows
      .filter((r) => r.daysLeft >= lo && r.daysLeft < hi && r.price >= f.min && (!f.hideRisk || (r.risk !== "high" && r.risk !== "medium")))
      .sort((a, b) => (sameDay ? b.ret - a.ret : b.apr - a.apr));
    $("#yList").innerHTML = list.length
      ? `<div class="ytable"><div class="yrow yh"><span>Market</span><span>Buy</span><span class="r">Price</span><span class="r">Return</span><span class="r">${sameDay ? "Per day" : "Per year"}</span><span class="r">Closes in</span><span class="r">Depth</span><span>Check</span></div>
        ${list.slice(0, 80).map((r) => `<a class="yrow" href="#/m/${r.id}">
          <span class="ym"><b>${esc(r.label ? `${r.eventTitle} · ${r.label}` : r.question)}</b></span>
          <span><span class="tag ${r.side === "YES" ? "yes" : "no"}">${esc(r.outcome)}</span></span>
          <span class="r mono">${cents(r.price)}</span>
          <span class="r mono">${pct(r.ret, 2)}</span>
          <span class="r mono strong">${sameDay ? pct(r.ret, 2) : r.apr >= 10 ? `${Math.round(r.apr * 100).toLocaleString()}%` : pct(r.apr, 1)}</span>
          <span class="r mono">${timeLeft(r.daysLeft)}</span>
          <span class="r mono">${usd(r.liquidity)}</span>
          <span class="ychk">${r.modelWin != null ? `<span class="tag ${r.modelWin >= r.price ? "yes" : "no"}">Model ${pct(r.modelWin, 1)}</span>` : ""}${r.riskNotes.length ? `<span class="tag amber" title="${esc(r.riskNotes.join(" · "))}">${r.riskNotes.length} rule ${r.riskNotes.length === 1 ? "alert" : "alerts"}</span>` : r.modelWin == null ? `<span class="sub">Rules clear</span>` : ""}${r.fees ? `<span class="tag">Fees</span>` : ""}</span>
        </a>`).join("")}</div>
        <p class="sub" style="margin-top:14px">${list.length} outcomes match.${sameDay ? " Same-day payouts are ranked by the return itself; a yearly figure would mean little over a few hours." : " Short deadlines turn small gains into large yearly figures; open a market to see the real cost at your size."}</p>`
      : `<div class="empty">No outcome matches these filters right now. Try a longer window or a lower starting price.</div>`;
  };
  $("#yTools").addEventListener("click", (e) => {
    const b = e.target.closest("[data-within],[data-min]");
    if (!b) return;
    if (b.dataset.within) f.window = b.dataset.within;
    if (b.dataset.min) f.min = Number(b.dataset.min);
    store.set("yieldF2", f);
    $("#yTools").querySelectorAll("[data-within]").forEach((x) => x.classList.toggle("on", x.dataset.within === f.window));
    $("#yTools").querySelectorAll("[data-min]").forEach((x) => x.classList.toggle("on", Number(x.dataset.min) === f.min));
    render();
  });
  $("#hideRisk").addEventListener("change", (e) => {
    f.hideRisk = e.target.checked;
    store.set("yieldF2", f);
    render();
  });
  render();
}

/* ---------- flow ---------- */

async function viewFlow() {
  setNav("flow");
  const min = store.get("flowMin", 5000);
  view.innerHTML = `
    <section class="head"><p class="crumb">Flow</p>
      <h1>${title("Where the money", "is moving right now.")}</h1>
      <p class="lede">Every large trade across Polymarket as it happens, the markets drawing the most size, and the biggest price moves of the day. Where we model a market, we show whether the trade agrees with our odds.</p>
    </section>
    <div class="toolbar" id="fTools"><span class="tl">Trades from</span>${[1000, 5000, 25000].map((v) => `<button class="chip ${v === min ? "on" : ""}" data-min="${v}">${usd(v)}</button>`).join("")}<span class="spacer"></span><span class="sub" id="fStamp"></span></div>
    <div class="flow">
      <div class="panel"><h3>Large trades</h3><p class="sub">Newest first. Green leans toward the first outcome (usually YES), red toward the second.</p><div id="fTrades"><div class="loading">Loading trades…</div></div></div>
      <div>
        <div class="panel"><h3>Most size</h3><p class="sub">Markets with the most large-trade money in this feed, and which way it went.</p><div id="fMarkets"></div></div>
        <div class="panel"><h3>Biggest moves today</h3><p class="sub">YES price change over 24 hours, markets with $5K+ volume.</p><div id="fMovers"></div></div>
      </div>
    </div>`;
  const load = async () => {
    try {
      const d = await api(`/api/flow?min=${store.get("flowMin", 5000)}`);
      $("#fStamp") && ($("#fStamp").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · refreshes every 45 s`);
      $("#fTrades").innerHTML = d.trades.length
        ? `<div class="flist">${d.trades.slice(0, 60).map((t) => `<div class="frow">
            <div class="f1">${t.id ? `<a href="#/m/${t.id}">${esc(t.title)}</a>` : `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)} ↗</a>`}<b class="mono">${usd(t.usd)}</b></div>
            <div class="f2"><span class="${leanCls(t)}">${tradeVerb(t)} at ${cents(t.price)}</span>${t.model ? `<span class="tag ${t.model === "with" ? "yes" : "no"}">${t.model === "with" ? "Agrees with Vernier" : "Against Vernier"}</span>` : ""}<span class="grow"></span><a href="${profile(t.wallet)}" target="_blank" rel="noopener" class="t-who">${esc(t.name)}</a><span class="t-when">${sinceT(t.t)}</span></div></div>`).join("")}</div>`
        : `<div class="empty slim">No trade this large in the recent feed.</div>`;
      $("#fMarkets").innerHTML = d.markets.map((g) => {
        const share = g.total ? g.toFirst / g.total : 0.5;
        return `<div class="fm">${g.id ? `<a href="#/m/${g.id}">${esc(g.title)}</a>` : `<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.title)} ↗</a>`}
          <div class="lean-bar"><i style="width:${share * 100}%"></i></div><div class="lean-lbl"><span>${usd(g.toFirst)} ${esc(g.first || "Yes")}</span><span>${g.toSecond ? `${usd(g.toSecond)} ${esc(g.second || "No")}` : "nothing the other way"}</span></div></div>`;
      }).join("") || `<p class="sub">Nothing yet.</p>`;
      $("#fMovers").innerHTML = d.movers.slice(0, 12).map((x) => `<a class="sib" href="#/m/${x.id}"><span>${esc(x.question)}</span><span class="mono ${x.change1d > 0 ? "up" : "down"}">${x.change1d > 0 ? "+" : ""}${(x.change1d * 100).toFixed(1)}</span></a>`).join("") || `<p class="sub">Quiet day so far.</p>`;
    } catch (e) {
      $("#fTrades") && ($("#fTrades").innerHTML = errorBox(e));
    }
  };
  $("#fTools").addEventListener("click", (e) => {
    const b = e.target.closest("[data-min]");
    if (!b) return;
    store.set("flowMin", Number(b.dataset.min));
    $("#fTools").querySelectorAll("[data-min]").forEach((x) => x.classList.toggle("on", x === b));
    $("#fTrades").innerHTML = `<div class="loading">Loading trades…</div>`;
    load();
  });
  await load();
  pageTimer = setInterval(load, 45_000);
}

/* ---------- watchlist page ---------- */

async function viewWatch() {
  setNav("watch");
  const w = watchList();
  const ids = Object.keys(w);
  view.innerHTML = `
    <section class="head"><p class="crumb">Watchlist</p>
      <h1>${title("Markets you are watching,", "and what changed since.")}</h1>
      <p class="lede">Tap the star on any market to keep it here. Your list stays in this browser; nothing is sent to us.</p>
    </section><div id="wList">${ids.length ? `<div class="loading">Loading your markets…</div>` : `<div class="empty">Nothing here yet. Open <a class="link" href="#/board">Price gaps</a> or any market and tap ☆ to start a list.</div>`}</div>`;
  if (!ids.length) return;
  try {
    const rows = await api(`/api/watch?ids=${ids.map(encodeURIComponent).join(",")}`);
    $("#wList").innerHTML = `<div class="ytable"><div class="yrow wr yh"><span>Market</span><span class="r">YES now</span><span class="r">Since added</span><span class="r">Vernier</span><span class="r">Worth / share</span><span class="r">Closes in</span><span></span></div>
      ${rows.map((r) => {
        const saved = w[r.id];
        if (!r.live) return `<div class="yrow wr"><span class="ym"><b>Market ${esc(r.id)}</b><small>Closed or no longer in the live scan</small></span><span></span><span></span><span></span><span></span><span></span><span>${starBtn(r.id, null)}</span></div>`;
        const d = saved?.p != null ? r.yes - saved.p : null;
        return `<a class="yrow wr" href="#/m/${r.id}"><span class="ym"><b>${esc(r.question)}</b><small>Added ${ago(saved.at)}</small></span>
          <span class="r mono">${pct(r.yes)}</span>
          <span class="r mono ${d > 0 ? "up" : d < 0 ? "down" : ""}">${d == null ? "–" : `${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)} pts`}</span>
          <span class="r mono">${pct(r.fair)}</span>
          <span class="r mono">${r.side && r.edge > 0 ? `+${cents(r.edge)} ${r.side}` : "–"}</span>
          <span class="r mono">${timeLeft(r.daysLeft)}</span>
          <span>${starBtn(r.id, r.yes)}</span></a>`;
      }).join("")}</div>`;
  } catch (e) {
    $("#wList").innerHTML = errorBox(e);
  }
}

const arbTabs = (on) => `<div class="seg" style="margin-top:22px"><a href="#/ladders" class="${on === "ladders" ? "on" : ""}">Ladder breaks</a><a href="#/baskets" class="${on === "baskets" ? "on" : ""}">Baskets</a><a href="#/negrisk" class="${on === "negrisk" ? "on" : ""}">Outcome sums</a></div>`;

/* ---------- landing ---------- */

let stopHalftone = null;

function searchForm(placeholder = "Paste a polymarket.com/event/… link or type words from a question") {
  return `<form class="search" id="search"><input id="q" placeholder="${esc(placeholder)}" aria-label="Find a market" autocomplete="off" /><button class="btn dark">Read this market</button></form>`;
}
function bindSearch() {
  $("#search")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#q").value.trim();
    if (q) location.hash = `#/find/${encodeURIComponent(q)}`;
  });
}

function stripItems(s) {
  if (!s?.scannedAt) return `<div class="strip-in"><a href="#/board"><span>First market scan running…</span></a></div>`;
  const items = [
    ["#/board", s.markets.toLocaleString(), "markets read"],
    ["#/board", s.modeled, "priced by the model"],
    ["#/board", s.gaps, "price gaps"],
    ["#/ladders", s.ladderBreaks, "ladder breaks"],
    ["#/baskets", s.bookArbs, "baskets under $1"],
    ["#/yield", s.yields ?? 0, "yields this month"],
    ["#/fineprint", s.fineFlags, "rule alerts"],
    ["#/record", (s.ledger?.forecasts ?? 0).toLocaleString(), "forecasts sealed"],
  ];
  const one = (dup) => items.map(([h, b, l]) => `<a href="${h}" class="${dup ? "dup" : ""}" ${dup ? 'aria-hidden="true" tabindex="-1"' : ""}><b>${esc(b)}</b><span>${esc(l)}</span></a>`).join("");
  return `<div class="strip-in"><div class="strip-track">${one(false)}${one(true)}</div></div>`;
}

function reveal() {
  const io = new IntersectionObserver(
    (es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
    { rootMargin: "0px 0px -8% 0px" }
  );
  view.querySelectorAll(".rv").forEach((el) => io.observe(el));
}

async function viewHome() {
  setNav("home");
  const s = summary || (await refreshSummary());
  view.innerHTML = `
    <section class="hero" aria-label="Vernier">
      <canvas id="field" aria-hidden="true"></canvas>
      <div class="hero-copy" id="heroCopy">
        <h1>${title("Read the odds", "before you take them.")}</h1>
        <p class="hero-sub">Vernier prices Polymarket crypto markets from the live coin price, then shows where the crowd is off after trading costs.</p>
        <div class="cta-wrap"><a class="cta" href="#/board">Open the board</a></div>
      </div>
      <div class="strip" id="strip">${stripItems(s)}</div>
    </section>

    <div class="wrap">
      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Right now,", "the widest gaps.")}</h2>
          <p>Markets where our odds beat the price you can actually buy at, by more than the cost of trading. <a class="link" href="#/board">All ${s?.gaps ?? ""} gaps →</a></p>
        </div>
        <div class="grid three" id="topGaps"><div class="loading">Loading markets…</div></div>
      </section>

      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Seven ways", "to read a market.")}</h2>
          <p>Each one answers a single question before you trade. Counts are live from the last scan.</p>
        </div>
        <div class="readings">
          ${[
            ["#/board", "Price gaps", "Is the price wrong? Our odds from live spot and volatility, compared with the price you can buy at.", s?.gaps, "worth trading"],
            ["#/yield", "Yield", "Which near-certain outcomes pay the most per year, and which ones have rules that could still bite?", s?.yields, "this month"],
            ["#/flow", "Flow", "Where is the big money going? Every large trade, the markets drawing the most size, and the day's biggest moves.", "Live", "large trades"],
            ["#/ladders", "Ladder breaks", "Is a harder outcome priced above an easier one? Then buying both sides locks a profit.", s?.ladderBreaks, "locked pairs"],
            ["#/baskets", "Baskets", "Do the outcomes of one event add up to $1? If buying all of them costs less, the basket pays.", s?.bookArbs, "under $1"],
            ["#/fineprint", "Fine print", "Does the rule say what the headline says? Announcements, revisions, disputed oracle results.", s?.fineFlags, "read first"],
            ["#/record", "Track record", "Were we right before? Every forecast is sealed hourly and scored against the market when it settles.", s?.ledger?.forecasts?.toLocaleString(), "sealed"],
          ]
            .map(([h, t, p, n, l], i) => `<a class="reading" href="${h}"><span class="ix">0${i + 1}</span><h3>${t}</h3><p>${p}</p><span class="count">${n ?? "–"}<small>${l}</small></span><span class="arr" aria-hidden="true">→</span></a>`)
            .join("")}
        </div>
      </section>

      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("How a price", "is read.")}</h2>
          <p>Three inputs, all public, refreshed every three minutes.</p>
        </div>
        <div class="steps">
          <div class="step"><small>01 · Where the coin is</small><h3>Live spot from Coinbase</h3><p>Plus the highest and lowest price since the market opened, so a target that was already touched counts as touched.</p><p class="live">${s?.modeled ?? "–"} crypto markets priced now</p></div>
          <div class="step"><small>02 · How far it can move</small><h3>Volatility and time left</h3><p>Recent and long-run swings are blended, with extra weight on sudden moves, and scaled to the hours left before the deadline.</p><p class="live">BTC · ETH · SOL · XRP · DOGE</p></div>
          <div class="step"><small>03 · What you would pay</small><h3>The real buy price</h3><p>We compare against the ask for YES and the bid for NO, so the gap you see is what is left after crossing the spread.</p><p class="live">Listed from ${cents(s?.minEdge ?? 0.02, 0)} per share and $500 depth</p></div>
        </div>
      </section>

      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Sealed before,", "scored after.")}</h2>
          <p>Each hour every live forecast is hashed into one fingerprint. Anyone can check a forecast against it in the browser. <a class="link" href="#/record">Verify a seal →</a></p>
        </div>
        <div class="proof" id="proof">
          <div><b>${(s?.ledger?.forecasts ?? 0).toLocaleString()}</b><span>forecasts on the record</span></div>
          <div><b>${s?.ledger?.epochs ?? 0}</b><span>hourly seals written</span></div>
          <div><b>–</b><span>settled and scored</span></div>
          <div><b>–</b><span>our Brier vs market (lower wins)</span></div>
        </div>
      </section>

      <section class="closing rv">
        <h2 class="h2">${title("Have a market in mind?", "Read it here.")}</h2>
        ${searchForm("Paste a Polymarket link or type a few words")}
      </section>
    </div>`;

  stopHalftone = mountHalftone($("#field"), { clearEl: $("#heroCopy") });
  bindSearch();
  reveal();

  api("/api/board?gaps=1&limit=3")
    .then((rows) => {
      $("#topGaps").innerHTML = rows.length ? rows.map(marketCard).join("") : `<div class="empty" style="grid-column:1/-1">No market is off by more than the trading cost right now. The board refreshes every 3 minutes.</div>`;
    })
    .catch((e) => ($("#topGaps").innerHTML = errorBox(e)));
  api("/api/record")
    .then((r) => {
      const f = (v) => (v == null ? "–" : v.toFixed(3));
      const cells = $("#proof").children;
      cells[2].innerHTML = `<b>${r.settled}</b><span>settled and scored · ${r.pending} open</span>`;
      cells[3].innerHTML = `<b>${r.settled ? `${f(r.modelBrier)}<span style="font-size:.5em;color:var(--soft)"> / ${f(r.crowdBrier)}</span>` : "–"}</b><span>our Brier / market Brier (lower wins)</span>`;
    })
    .catch(() => {});
}

/* ---------- chrome ---------- */

const burger = $("#burger");
const sheet = $("#sheet");
function closeSheet() {
  sheet.hidden = true;
  burger.setAttribute("aria-expanded", "false");
}
burger.addEventListener("click", () => {
  const open = sheet.hidden;
  sheet.hidden = !open;
  burger.setAttribute("aria-expanded", String(open));
});
const topBar = $("#top");
window.addEventListener("scroll", () => topBar.classList.toggle("scrolled", window.scrollY > 8), { passive: true });

/* ---------- router ---------- */

async function route() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ""));
  const [page, ...rest] = h.split("/");
  const arg = rest.join("/");
  window.scrollTo(0, 0);
  if (stopHalftone) (stopHalftone(), (stopHalftone = null));
  clearPageTimer();
  closeSheet();
  try {
    if (!page) return await viewHome();
    if (page === "board") return await viewBoard();
    if (page === "yield") return await viewYield();
    if (page === "flow") return await viewFlow();
    if (page === "watch") return await viewWatch();
    if (page === "m" && arg) return await viewMarket(arg, false);
    if (page === "find" && arg) return await viewMarket(arg, true);
    if (page === "ladders") return await viewLadders();
    if (page === "baskets") return await viewBaskets();
    if (page === "fineprint") return await viewFine();
    if (page === "traps") return await viewTraps();
    if (page === "negrisk") return await viewNegRisk();
    if (page === "slate") return await viewSlate();
    if (page === "record") return await viewRecord();
    if (page === "agents") return await viewAgents();
    return await viewBoard();
  } catch (e) {
    view.innerHTML = errorBox(e);
  }
}
window.addEventListener("hashchange", route);
updateWatchCount();
refreshSummary().then(route);
