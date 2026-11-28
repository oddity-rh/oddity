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
      const v = localStorage.getItem(`oddity:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`oddity:${k}`, JSON.stringify(v));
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
    ($("#footToken") || {}).innerHTML = summary.token ? `<span class="mono">${esc(summary.token.ca)}</span>` : `<a href="https://x.com/oddity_rh" target="_blank" rel="noopener">Contract announced on X</a>`;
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
  return `<a class="card" data-id="${esc(r.id)}" href="#/m/${encodeURIComponent(r.id)}">
    <div class="card-top"><span class="tag">${esc(r.inputs?.asset || r.domain?.label || "")} · ${MODEL_TAG[r.model] || "Model"}</span><span class="ct-r">${tag}${starBtn(r.id, r.yes)}</span></div>
    <p class="q">${esc(r.question)}</p>
    <div class="pair"><div><small>Market says</small><b data-v="yes">${pct(r.yes)}</b></div><div class="ours"><small>Oddity says</small><b data-v="fair">${pct(r.fair)}</b></div></div>
    ${scale(r.yes, r.fair, r.side)}
    ${actionLine(r, summary?.minEdge)}
    ${r.reason ? `<p class="reason">${esc(r.reason)}</p>` : ""}
    <div class="meta"><span>Closes in <b>${timeLeft(r.daysLeft)}</b></span><span>24h volume <b>${usd(r.volume24h)}</b></span><span>Buy/sell gap <b>${cents(r.spread)}</b></span>${fineBadge(r.fine)}</div>
  </a>`;
}

function setNav(name) {
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === name));
  document.querySelectorAll(".ng").forEach((g) => g.classList.toggle("on", g.dataset.group.split(" ").includes(name)));
  if (document.activeElement?.closest?.(".ng")) document.activeElement.blur();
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
      <div><b>◆&nbsp; Oddity says</b>Our probability: from the price model for crypto prices, from four order-book signals for everything else. Green bar when YES is cheap, red when NO is.</div>
      <div><b>Worth per share ${tip("edge")}</b>Our probability minus the price you would pay right now, after crossing the buy/sell gap. We list it only when it is ${cents(s?.minEdge ?? 0.02, 0)} or more.</div>
    </div>
    <div class="toolbar" id="toolbar">
      ${[["all", "All topics"], ...(s?.domains || []).map((d) => [d.id, d.label])].map(([id, l]) => `<button class="chip ${id === topic ? "on" : ""}" data-topic="${id}">${esc(l)}</button>`).join("")}
      ${topic === "crypto" ? `<span class="tsep"></span>${["ALL", "BTC", "ETH", "SOL", "XRP", "DOGE"].map((a) => `<button class="chip sm ${a === asset ? "on" : ""}" data-asset="${a}">${a === "ALL" ? "All coins" : a}</button>`).join("")}` : ""}
      <span class="spacer"></span>
      ${tip("model")}<div class="seg mini" id="srcSeg" title="Which model priced the market">${[["all", "Any model"], ["price", "Price model"], ["actuarial", "Order-book"]].map(([id, l]) => `<button class="${id === src ? "on" : ""}" data-src="${id}">${l}</button>`).join("")}</div>
      <label class="toggle"><input type="checkbox" id="onlyGaps" ${onlyGaps ? "checked" : ""}/> Only show markets worth trading</label>
    </div>
    <div id="cards" class="grid"><div class="loading">Loading markets…</div></div>
    ${srcNote(SRC.scan + " Cards update in place every minute.")}`;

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
    clearPageTimer();
    pageTimer = setInterval(async () => {
      try {
        const fresh = await api(`/api/board?domain=${topic}&model=${src}&limit=200${onlyGaps ? "&gaps=1" : ""}`);
        for (const r of fresh) {
          const card = view.querySelector(`.card[data-id="${CSS.escape(r.id)}"]`);
          if (!card) continue;
          for (const [k, v] of [["yes", r.yes], ["fair", r.fair]]) {
            const el = card.querySelector(`[data-v="${k}"]`);
            const txt = pct(v);
            if (el && el.textContent !== txt) flashNum(el, txt, parseFloat(txt) > parseFloat(el.textContent));
          }
        }
      } catch {}
    }, 60_000);
    ($("#cards") || {}).innerHTML = rows.length
      ? rows.slice(0, 60).map(marketCard).join("")
      : `<div class="empty" style="grid-column:1/-1">No market in this view is off by more than the trading cost right now. Untick the filter to see every priced market.</div>`;
  } catch (e) {
    ($("#cards") || {}).innerHTML = errorBox(e);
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
  document.title = `${m.question} · Oddity`;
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
      : m.ai
      ? `<p class="sub">This price comes from the AI panel's read below: the base rate, the fine print and the chief forecaster's final call.</p>`
      : `<p class="sub">Run the AI panel below: it checks the base rate and reads the rules before giving a probability.</p>`;

  view.innerHTML = `
    <section class="head">
      <p class="crumb"><a href="#/board">← Price gaps</a><span>·</span><span>${esc(m.domain?.label || "")}</span></p>
      <h1 class="q-title">${esc(m.question)}</h1>
      <p class="sub">${esc(m.eventTitle)} · closes in ${timeLeft(m.daysLeft)} · <a href="${esc(m.url)}" target="_blank" rel="noopener" class="link">Open on Polymarket ↗</a></p>
      <div class="head-act">${starBtn(m.id, m.yes, true)}<button class="btn" data-copy="${esc(location.origin + "/#/m/" + m.id)}" data-msg="Link copied">Copy link</button></div>
    </section>
    <div class="mbar" id="mbar" aria-hidden="true"><div class="mbar-in">
      <span class="mbar-q">${esc(m.question)}</span>
      <span class="mbar-n"><small>Market</small><b class="mono">${pct(m.yes)}</b></span>
      <span class="mbar-n"><small>Oddity</small><b class="mono">${pct(m.fair ?? m.ai?.probability)}</b></span>
      ${m.side && m.edge >= (s?.minEdge ?? 0.02) ? `<span class="tag ${m.side === "YES" ? "yes" : "no"}">Buy ${m.side} at ${cents(m.entry)} · +${cents(m.edge)}</span>` : `<span class="tag">No trade</span>`}
    </div></div>
    <div class="detail">
      <div>
        <div class="panel">
          <div class="big"><div><small>Market says</small><b>${pct(m.yes)}</b></div><div class="ours"><small>Oddity says</small><b>${pct(m.fair ?? m.ai?.probability)}</b></div></div>
          ${scale(m.yes, m.fair ?? m.ai?.probability ?? null, m.side)}
          ${actionLine(m, s?.minEdge)}
          <div class="meta"><span>Best buy (ask) <b>${cents(m.ask)}</b></span><span>Best sell (bid) <b>${cents(m.bid)}</b></span><span>24h move <b>${m.change1d >= 0 ? "+" : ""}${cents(m.change1d)}</b></span><span>24h volume <b>${usd(m.volume24h)}</b></span><span>Order book depth <b>${usd(m.liquidity)}</b></span><span>Taker fee ${tip("fee")} <b>${m.feeRate ? `${(m.fee * 100).toFixed(2)}¢ / share` : "None"}</b></span></div>
          ${srcNote(SRC.scan)}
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
        <div class="panel"><h3>How much to put in ${tip("kelly")}</h3><p class="sub">Quarter-Kelly: a conservative size that grows a bankroll when our odds are right, and caps any single bet at 10%. Holding several bets? Add this one to a slate.</p>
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
    ($("#sizes") || {}).innerHTML = m.side && k > 0
      ? `<div><b>${usd(stake)}</b><small>stake on ${m.side} (${(k * 100).toFixed(1)}%)</small></div><div><b>${Math.floor(stake / m.entry).toLocaleString()}</b><small>shares at ${cents(m.entry)}</small></div><div><b>+${usd(stake * (m.winProb / m.entry - 1))}</b><small>expected profit</small></div>`
      : `<div style="grid-column:1/-1"><b>$0</b><small>No position: there is no gap worth paying the spread for.</small></div>`;
  };
  $("#bankroll").addEventListener("input", renderSizes);
  renderSizes();
  const slateLabel = () => ($("#slateBtn").textContent = slateIds().includes(m.id) ? "✓ In your slate (remove)" : "+ Add to slate");
  $("#slateBtn").addEventListener("click", () => (toggleSlate(m.id), slateLabel(), toast(slateIds().includes(m.id) ? "Added to your slate" : "Removed from your slate")));
  slateLabel();
  const big = view.querySelector(".big");
  if (big && "IntersectionObserver" in window) {
    const io = new IntersectionObserver(([e]) => $("#mbar")?.classList.toggle("show", !e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(big);
  }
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
        <p class="sub">Read ${ago(r.at)} by ${esc(modelName(r.model))}${r.web === false ? ", from the market's rules, prices and order book" : ", with a live web search"}. ${qc?.total ? `${qc.verified} of ${qc.total} figures the analyst quoted match the live market data (${qc.integrity}%).` : r.priceCheck.checked ? `${r.priceCheck.checked - r.priceCheck.mismatched} of ${r.priceCheck.checked} market prices it quoted match the live data.` : ""}</p>
      </div>`;
    return;
  }
  if (!s?.ai) {
    el.innerHTML = `<h3>AI panel</h3><p class="sub">Three roles read the market in turn: a base-rate analyst, a trap devil for the fine print, and a chief forecaster who gives the final probability. Every figure they quote is checked against the live data. The two strongest non-crypto gaps are read automatically each hour; details on the <a href="#/agents">$ODDS page</a>.</p>`;
    return;
  }
  el.innerHTML = `<h3>AI panel</h3><p class="sub">Three roles read this market in turn: a base-rate analyst (how often events like this happen), a trap devil (the fine print), and a chief forecaster who gives the final probability and what would prove it wrong. Takes one to three minutes; you can keep reading the page meanwhile.</p>
    <button class="btn dark" id="aiBtn">Run the AI panel</button> <span class="sub" id="aiMsg"></span>`;
  $("#aiBtn").addEventListener("click", async () => {
    const btn = $("#aiBtn");
    btn.disabled = true;
    const t0 = Date.now();
    const tick = () => $("#aiMsg") && ($("#aiMsg").textContent = `The panel is reading this market… ${Math.round((Date.now() - t0) / 1000)}s (usually 1–3 min)`);
    tick();
    const timer = setInterval(tick, 1000);
    try {
      const out = await api("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: m.id, wallet: store.get("wallet", "") }) });
      m.ai = out.read;
      renderAi(m, s);
      toast("AI panel finished");
    } catch (e) {
      btn.disabled = false;
      $("#aiMsg").textContent = e.message;
    } finally {
      clearInterval(timer);
    }
  });
}

function trapTag(t) {
  if (!t || !t.count) return `<span class="tag">Trap score 0</span>`;
  return `<span class="tag ${t.verdict === "high" ? "no" : t.verdict === "caution" ? "amber" : ""}" title="Each high trap adds 38, medium 22, low 10 (max 98)">Trap score ${t.score} · ${t.verdict === "high" ? "high dispute risk" : t.verdict === "caution" ? "read first" : "clean"}</span>${tip("trap")}`;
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
  // The signals count only as much as their settled record has earned.
  if (m.weight != null && m.weight < 1) {
    const v = m.fair - run;
    rows.push(`<div class="wf-row ${Math.abs(v) < 0.0005 ? "zero" : ""}"><span class="wf-l"><b>Earned weight · ${Math.round(m.weight * 100)}%</b><small>The signals count only as much as their settled forecasts have earned. <a class="link" href="#/record">See the record</a></small></span>${bar(v)}<span class="mono">${pts(v)}</span></div>`);
  }
  const verdict = { buy_yes: "YES looks cheap", buy_no: "NO looks cheap", spread_trap: "The buy/sell gap eats the edge", efficient: "Fairly priced" }[m.verdict] || "";
  return `<div class="wf">
    <div class="wf-row total"><span class="wf-l"><b>Market price</b><small>Last YES price on Polymarket</small></span><span></span><span class="mono">${pct(m.yes)}</span></div>
    ${rows.join("")}
    <div class="wf-row total"><span class="wf-l"><b>Oddity price</b><small>${esc(verdict)} · confidence ${pct(m.confidence, 0)} (deeper book and tighter spread score higher)</small></span><span></span><span class="mono">${pct(m.fair)}</span></div>
  </div>
  <p class="sub" style="margin-top:12px">Each signal is capped so no single one can move the price far. We only call a trade when the weighted move is at least 2.2 points and still worth more than 1¢ a share after paying half the buy/sell gap.</p>`;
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
    ($("#sSrc") || {}).innerHTML = ids.length ? `${ids.length} picks you added · <a class="link" href="#" id="sClear">clear</a>` : "Showing the 8 strongest live gaps, one per event. Add your own from any market page.";
    $("#sClear")?.addEventListener("click", (e) => (e.preventDefault(), store.set("slate", []), run()));
    try {
      const d = await api(`/api/slate?bankroll=${b}&cap=${c / 100}${ids.length ? `&ids=${ids.join(",")}` : ""}`);
      ($("#slateOut") || {}).innerHTML = `
        <div class="stats four">
          <div class="stat"><b>${dollars(d.total)}</b><span>in play (${pct(d.totalPct)} of bankroll)</span></div>
          <div class="stat"><b>${dollars(d.reserve)}</b><span>kept in cash</span></div>
          <div class="stat"><b>+${dollars(d.expectedUsd)}</b><span>expected profit if our odds are right</span></div>
          <div class="stat"><b>${d.legs.length}</b><span>picks${d.capped ? " · scaled down to your cap" : ""}</span></div>
        </div>
        ${d.legs.length ? `<div class="ytable slate">
          <div class="yrow yh"><span>Market</span><span>Side</span><span>Entry</span><span>Win chance</span><span>Kelly ¼ ${tip("kelly")}</span><span>Topic shrink ${tip("shrink")}</span><span>Final</span><span>Stake</span><span>Expected</span></div>
          ${d.legs.map((l) => `<a class="yrow" href="#/m/${l.id}"><span class="ym"><b>${esc(l.question)}</b><small>${esc(l.domain?.label || "")} · ${MODEL_TAG[l.model] || ""}</small></span>
            <span><span class="tag ${l.side === "YES" ? "yes" : "no"}">${l.side}</span></span><span class="mono">${cents(l.entry)}</span><span class="mono">${pct(l.winProb)}</span><span class="mono">${pct(l.rawPct, 2)}</span><span class="mono">×${l.haircut.toFixed(2)}</span><span class="mono">${pct(l.pct, 2)}</span><b class="mono">${dollars(l.usd)}</b><span class="mono up">+${dollars(l.expectedUsd)}</span></a>`).join("")}
        </div>` : `<div class="empty">No picks with an edge right now.</div>`}
        ${srcNote(SRC.scan + " Sizes assume our odds are right; an edge is not a guarantee.")}`;
    } catch (e) {
      ($("#slateOut") || {}).innerHTML = errorBox(e);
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
      <div class="meta" style="margin-top:10px"><span>YES <b>${pct(r.yes)}</b></span><span>Oddity <b>${pct(r.fair)}</b></span><span>24h volume <b>${usd(r.volume24h)}</b></span><span>Depth <b>${usd(r.liquidity)}</b></span><span>Closes in <b>${timeLeft(r.daysLeft)}</b></span></div>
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

/* ---------- today: the day in one read ---------- */

async function viewToday() {
  setNav("today");
  loading();
  const d = await api("/api/today");
  const s = d.settled;
  const day = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const verdict = (r) => (r.modelErr < r.crowdErr ? `<span class="ok">Oddity</span>` : r.modelErr > r.crowdErr ? `<span class="bad">Market</span>` : "Tie");
  const settledRows = s.rows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th class="r">Result</th><th class="r">Oddity</th><th class="r">Market</th><th class="r">Closer</th></tr></thead><tbody>${s.rows
        .map((r) => `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.question)}</a></td><td class="r">${r.outcome ? "YES" : "NO"}</td><td class="r mono">${pct(r.fair)}</td><td class="r mono">${pct(r.crowd)}</td><td class="r">${verdict(r)}</td></tr>`)
        .join("")}</tbody></table></div>`
    : `<div class="empty">Nothing sealed by Oddity has settled in the last 24 hours. Daily crypto markets settle every day at noon ET.</div>`;
  const closing = d.closing.length
    ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th class="r">Closes in</th><th class="r">Market</th><th class="r">Oddity</th><th class="r">Apart</th></tr></thead><tbody>${d.closing
        .map((r) => `<tr><td><a href="#/m/${encodeURIComponent(r.id)}">${esc(r.question)}</a></td><td class="r">${timeLeft(r.daysLeft)}</td><td class="r mono">${pct(r.yes)}</td><td class="r mono"><b>${pct(r.fair)}</b></td><td class="r mono">${pts(r.fair - r.yes)}</td></tr>`)
        .join("")}</tbody></table></div>`
    : `<div class="empty">No market closing in the next 24 hours where Oddity and the market are 3+ points apart.</div>`;
  view.innerHTML = `
    <section class="head"><p class="crumb">${esc(day)}</p>
      <h1>${title("Today,", "in one read.")}</h1>
      <p class="lede">What settled since yesterday and who called it closer, what closes in the next 24 hours where we see it differently, and the widest gaps on the board right now.</p>
    </section>
    <div class="stats">
      <div class="stat"><b>${s.count}</b><span>sealed forecasts settled in the last 24 hours</span></div>
      <div class="stat"><b>${s.count ? `${s.closer}/${s.count}` : "–"}</b><span>where Oddity was closer than the market</span></div>
      <div class="stat"><b>${s.calls ? `${s.callsWon}/${s.calls}` : "–"}</b><span>won when we disagreed by 3+ points</span></div>
      <div class="stat"><b>${d.closing.length}</b><span>closing within 24 hours, 3+ points apart</span></div>
    </div>
    <div class="sec"><h2>Settled since yesterday</h2><span class="sub">The forecast that counts was sealed at least an hour before close. Biggest disagreements first.</span></div>
    ${settledRows}
    <div class="sec"><h2>Closing next, where we disagree</h2><span class="sub">Tomorrow's first rows above. Sealed every hour from now until close.</span></div>
    ${closing}
    <div class="sec"><h2>Widest gaps now</h2><span class="sub"><a class="link" href="#/board">All gaps →</a></span></div>
    <div class="grid three">${d.gaps.length ? d.gaps.map(marketCard).join("") : `<div class="empty" style="grid-column:1/-1">No market is off by more than the trading cost right now.</div>`}</div>`;
}

// Each model's weight is learned from its own settled forecasts; shown so anyone can see why.
function modelWeightsPanel(models) {
  const list = Object.entries(models || {}).filter(([, v]) => v.n);
  if (!list.length) return "";
  const f = (v) => (v == null ? "–" : v.toFixed(4));
  return `<div class="sec"><h2>Every model earns its weight</h2><span class="sub">Recomputed each time a market settles: Brier scores (lower is better). The weight is how much of a model's move away from the market price has scored best so far, so a model counts for more only once it beats the market.</span></div>
    <div class="table-wrap"><table><thead><tr><th>Model</th><th class="r">Settled</th><th class="r">Model alone</th><th class="r">Market</th><th class="r">Weight now</th></tr></thead><tbody>${list
      .map(([k, v]) => `<tr><td><b>${esc(MODEL_TAG[k] || k)}</b></td><td class="r mono">${v.n}</td><td class="r mono">${v.learning ? "–" : f(v.modelBrier)}</td><td class="r mono">${v.learning ? "–" : f(v.crowdBrier)}</td><td class="r mono"><b>${Math.round(v.weight * 100)}%${v.learning ? ` · starting, scored from 40 settled` : ""}</b></td></tr>`)
      .join("")}</tbody></table></div>`;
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
      <div class="stat"><b>${f(rec.modelBrier)}</b><span>Oddity Brier score (lower is better)</span></div>
      <div class="stat"><b>${f(rec.crowdBrier)}</b><span>Market price Brier score, same moments</span></div>
      <div class="stat"><b>${rec.disagreements ? `${rec.disagreementsWon}/${rec.disagreements}` : "–"}</b><span>times we were closer when we disagreed by 3+ points</span></div>
    </div>
    <div class="detail">
      <div class="panel chart"><h3>Calibration</h3><p class="sub">Dots on the dashed line mean that when we say 30%, it happens about 30% of the time. Dot size shows how many forecasts sit in that bucket.</p>${rec.settled ? calibrationChart(rec.buckets) : `<div class="empty">Scores appear as soon as the first sealed markets settle. Daily crypto markets settle every day at noon ET.</div>`}</div>
      <div class="panel"><h3>Verify a seal in your browser</h3><p class="sub">Pick an hour and a forecast. Your browser re-hashes it and walks the proof up to that hour's root on its own, so the check runs on your machine, not ours.</p>
        <label class="field">Sealed hour<select id="sealHour">${seals.map((e) => `<option value="${e.hour}">${new Date(e.hour * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC · ${e.count} forecasts</option>`).join("")}</select></label>
        <label class="field">Forecast<select id="sealLeaf"></select></label>
        <div id="verifyOut" class="sub"></div>
        <p style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 0"><button class="btn dark" id="verifyBtn">Verify</button><button class="btn" id="tamperBtn" title="Changes the forecast by one point before hashing">Try a 1-point edit</button></p>
      </div>
    </div>
    ${modelWeightsPanel(rec.models)}
    <div class="sec"><h2>Settled</h2><span class="sub">Squared error: 0 is perfect, 1 is fully wrong.</span>
      <div class="seg mini" id="recSeg" style="margin-left:auto">${[["calls", `When we disagreed · ${rec.disagreementsWon}/${rec.disagreements}`], ["all", "All recent"]].map(([id, l], i) => `<button class="${i ? "" : "on"}" data-r="${id}">${l}</button>`).join("")}</div></div>
    <div id="recRows"></div>
    <div class="sec"><h2>Hourly seals</h2><span class="sub">Root = one fingerprint covering every forecast that hour.</span></div>
    <div class="panel">${seals.length ? seals.map((e) => `<div class="seal"><span class="mono" style="overflow:hidden;text-overflow:ellipsis">${e.root}</span><span class="mono">${e.count}</span><span class="sub">${new Date(e.hour * 1000).toISOString().slice(5, 16).replace("T", " ")} UTC</span></div>`).join("") : `<p class="sub">First seal is written at the top of the next hour.</p>`}</div>`;

  const settledTable = (list) =>
    list.length
      ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th class="r">Result</th><th class="r">Oddity</th><th class="r">Market</th><th class="r">Closer</th></tr></thead><tbody>${list.map((r) => `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.question)}</a><small class="sub" style="display:block">${esc(MODEL_TAG[r.model] || r.model)} · ${new Date(r.end).toISOString().slice(0, 10)}</small></td><td class="r">${r.outcome ? "YES" : "NO"}</td><td class="r mono">${pct(r.fair)}</td><td class="r mono">${pct(r.crowd)}</td><td class="r ${r.modelErr < r.crowdErr ? "ok" : r.modelErr > r.crowdErr ? "bad" : ""}">${r.modelErr < r.crowdErr ? "Oddity" : r.modelErr > r.crowdErr ? "Market" : "Tie"}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">No settled markets yet. ${rec.pending} forecasts are waiting for their result.</div>`;
  const showRows = (k) => {
    $("#recRows").innerHTML = settledTable(k === "calls" ? rec.calls || [] : rec.recent);
    document.querySelectorAll("#recSeg button").forEach((b) => b.classList.toggle("on", b.dataset.r === k));
  };
  document.querySelectorAll("#recSeg button").forEach((b) => b.addEventListener("click", () => showRows(b.dataset.r)));
  showRows("calls");

  let detail = null;
  const loadHour = async () => {
    const h = $("#sealHour").value;
    if (!h) return;
    detail = await api(`/api/seals/${h}`);
    ($("#sealLeaf") || {}).innerHTML = detail.leaves.map((l, i) => `<option value="${i}">${esc(l.question.slice(0, 70))} · ${(l.fairBps / 100).toFixed(1)}%</option>`).join("");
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
    ($("#verifyOut") || {}).innerHTML = `<p>Forecast hashed: <b class="mono">${(fair / 100).toFixed(2)}% YES</b> vs market ${(l.crowdBps / 100).toFixed(2)}%</p>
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
    <section class="head"><p class="crumb">Agents &amp; $ODDS</p>
      <h1>${title("Plug the same reads", "into your own agent.")}</h1>
      <p class="lede">Everything on this site is available as an MCP server and a plain JSON API. No signup and no wallet connection.</p>
    </section>
    <div class="detail">
      <div>
        <div class="panel"><h3>MCP server</h3><p class="sub">Add this to Claude Code, Claude Desktop, Cursor or any MCP client.</p>
<pre class="code">{
  "mcpServers": {
    "oddity": { "url": "${origin}/mcp" }
  }
}</pre>
          <p class="sub">Claude Code, one line:</p><pre class="code">claude mcp add --transport http oddity ${origin}/mcp</pre>
          <dl class="kv" style="margin-top:12px">
            <dt><code>today</code></dt><dd>settled, closing next, widest gaps</dd>
            <dt><code>read_market</code></dt><dd>one market, fully priced</dd>
            <dt><code>list_price_gaps</code></dt><dd>model vs book, after costs</dd>
            <dt><code>list_ladder_breaks</code></dt><dd>locked-profit pairs</dd>
            <dt><code>list_book_sums</code></dt><dd>baskets off $1</dd>
            <dt><code>list_fine_print</code></dt><dd>rule and oracle flags</dd>
            <dt><code>ai_read</code></dt><dd>three-role AI panel</dd>
            <dt><code>list_outcome_sums</code></dt><dd>multi-outcome events vs $1</dd>
            <dt><code>list_traps</code></dt><dd>trap score 0–98</dd>
            <dt><code>kelly_slate</code></dt><dd>several bets sized together</dd>
            <dt><code>check_wallet</code></dt><dd>any wallet, scored vs Oddity</dd>
            <dt><code>list_traders</code></dt><dd>leaderboard + biggest wins</dd>
            <dt><code>market_holders</code></dt><dd>who holds, top traders badged</dd>
            <dt><code>list_rewards</code></dt><dd>liquidity + holding rewards</dd>
            <dt><code>list_settling</code></dt><dd>awaiting the oracle</dd>
            <dt><code>list_yield</code></dt><dd>near-certain outcomes, per year</dd>
            <dt><code>list_flow</code></dt><dd>large trades and movers</dd>
            <dt><code>fill_cost</code></dt><dd>live book walk for a size</dd>
            <dt><code>track_record</code></dt><dd>Brier vs market</dd>
            <dt><code>get_seal</code></dt><dd>hourly root + proofs</dd>
          </dl>
        </div>
        <div class="panel"><h3>Command line</h3><p class="sub">The same reads in a terminal, plus one command that adds Oddity to Claude Code, Claude Desktop and Cursor (your old config is backed up first).</p>
<pre class="code">npx oddityrh scan "fed rate cut december"
npx oddityrh slate --bankroll 500</pre>
          <p class="sub" style="margin-top:12px">Or install it once and use the short name. <code>oddity init</code> adds Oddity to your AI apps.</p>
<pre class="code">npm i -g oddityrh
oddity init
oddity gaps --topic crypto</pre>
          <p class="sub" style="margin-top:12px">Node 18 or newer. Package: <a class="link" href="https://www.npmjs.com/package/oddityrh" target="_blank" rel="noopener">oddityrh on npm ↗</a> · Source: <a class="link" href="https://github.com/oddity-rh/oddity" target="_blank" rel="noopener">oddity-rh/oddity ↗</a></p>
          <dl class="kv" style="margin-top:12px">
            <dt><code>today</code></dt><dd>the day in one read</dd>
            <dt><code>scan</code></dt><dd>one market, with each signal</dd>
            <dt><code>gaps</code> · <code>arb</code> · <code>traps</code> · <code>yield</code></dt><dd>the boards</dd>
            <dt><code>slate</code></dt><dd>several bets sized together</dd>
            <dt><code>wallet</code> · <code>traders</code> · <code>rewards</code></dt><dd>wallets and incentives</dd>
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
        <div class="panel"><h3>$ODDS holder tiers</h3><p class="sub">Holding $ODDS raises your daily AI reads. We only read your balance; paste any address, nothing to sign.</p>
          <div class="tiers" id="tiers"></div>
          <form id="walletForm" style="margin-top:16px"><label class="field">Your Robinhood Chain address<input id="wallet" placeholder="0x…" value="${esc(wallet)}" autocomplete="off" spellcheck="false"/></label><button class="btn dark">Check my tier</button></form>
          <p id="tierOut" class="sub" style="margin-top:10px"></p>
        </div>
        <div class="panel" id="burnPanel"><h3>Burn pass</h3><p class="sub">Burn <b id="burnMin">100,000</b> $ODDS to the dead address and paste the transaction here. The wallet that burned gets the top tier for 7 days; burning again adds 7 more. We read the transaction on Robinhood Chain, nothing to sign here.</p>
          <form id="burnForm"><label class="field">Burn transaction hash<input id="burnTx" placeholder="0x…" autocomplete="off" spellcheck="false"/></label><button class="btn dark">Claim pass</button></form>
          <p id="burnOut" class="sub" style="margin-top:10px"></p>
          <div id="burnList"></div>
        </div>
        <div class="panel"><h3>Token</h3><dl class="kv"><dt>Chain</dt><dd>Robinhood Chain (4663)</dd><dt>Contract</dt><dd>${s?.token ? `<span style="word-break:break-all">${esc(s.token.ca)}</span>` : `announced on <a class="link" href="https://x.com/oddity_rh" target="_blank" rel="noopener">@oddity_rh</a>`}</dd><dt>AI reads</dt><dd>${s?.ai ? "live" : "opening soon"}</dd></dl></div>
      </div>
    </div>`;
  const tiersEl = $("#tiers");
  const showTier = (t) => {
    tiersEl.innerHTML = (t?.tiers || [{ id: "visitor", name: "Visitor", min: 0, aiPerDay: 3 }, { id: "reader", name: "Reader", min: 1e6, aiPerDay: 15 }, { id: "augur", name: "Augur", min: 5e6, aiPerDay: 60 }])
      .map((x) => `<div class="tier ${t?.id === x.id ? "on" : ""}"><small class="sub">${esc(x.name)}</small><b>${x.aiPerDay}/day</b><small class="sub">${x.min ? `hold ${(x.min / 1e6).toFixed(0)}M $ODDS` : "everyone"}</small></div>`)
      .join("");
  };
  const check = async (addr) => {
    try {
      const t = await api(`/api/tier?wallet=${encodeURIComponent(addr)}`);
      showTier(t);
      $("#tierOut").textContent = t.wallet ? `${t.name}: ${Number(t.balance).toLocaleString()} $ODDS · ${t.aiPerDay} AI reads per day.${t.pass ? ` Burn pass active until ${new Date(t.pass.expires).toLocaleString()}.` : ""}` : addr ? "That is not a valid 0x address." : "";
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
      ($("#burnList") || {}).innerHTML = b.recent.length ? `<dl class="kv" style="margin-top:14px">${b.recent.slice(0, 6).map((x) => `<dt class="mono">${x.burner.slice(0, 6)}…${x.burner.slice(-4)}</dt><dd>${Math.round(x.amount).toLocaleString("en-US")} burned · ${ago(x.at)}</dd>`).join("")}</dl>` : "";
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
  toast(on ? "Added to your watchlist" : "Removed from your watchlist");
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
    ${fair != null ? `<line x1="0" x2="${W - padR}" y1="${y(fair)}" y2="${y(fair)}" stroke="#0a0a0a" stroke-dasharray="3 4" stroke-opacity=".55"/><text x="4" y="${y(fair) - 6}" class="ax strong">◆ Oddity ${(fair * 100).toFixed(1)}%</text>` : ""}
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
    <p class="sub" id="chartNote">YES price on Polymarket.${m.fair != null ? " The dashed line is Oddity's current probability." : ""}</p><div class="chart-box" id="chartBox"><div class="loading">Loading prices…</div></div>`;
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
      ($("#chartNote") || {}).innerHTML = `YES moved <b class="mono ${d > 0 ? "up" : d < 0 ? "down" : ""}">${d >= 0 ? "+" : ""}${(d * 100).toFixed(1)} pts</b> over this window, from ${pct(pts[0].p)} to ${pct(pts[pts.length - 1].p)}.${m.fair != null ? " Dashed line: Oddity now." : ""}`;
    }
  } catch (e) {
    ($("#chartBox") || {}).innerHTML = errorBox(e);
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
    ($("#fillOut") || {}).innerHTML = r.avg == null
      ? `<div class="action none">Nobody is selling ${side} right now.</div>`
      : `<div class="fill-grid">
          <div><small>Average price</small><b>${cents(r.avg)}</b></div>
          <div><small>Shares</small><b>${Math.floor(r.shares).toLocaleString()}</b></div>
          <div><small>Price impact</small><b>${r.avg - r.best >= 0.0005 ? "+" + cents(r.avg - r.best) : "none"}</b></div>
          <div><small>Pays if right</small><b>${usd(r.shares)}</b></div>
        </div>
        ${m.ask != null && side === "YES" && Math.abs(r.best - m.ask) >= 0.02 ? `<p class="src" style="margin:-4px 0 10px">The book moved since the last scan (ask was ${cents(m.ask)}). These figures use the live book.</p>` : ""}
        ${!r.full ? `<div class="action no">The book runs out after ${usd(r.spent)}. Only ${usd(depthUsd)} of ${side} is offered in total.</div>` : ""}
        ${edge != null ? `<div class="action ${edge >= 0.02 ? (side === "YES" ? "yes" : "yes") : edge > 0 ? "none" : "no"}">${edge > 0 ? `After impact you still have <b>+${cents(edge)}</b> per share against Oddity's ${pct(win)}.` : `At this size the average price is above Oddity's ${pct(win)} for ${side}. Smaller orders keep more of the edge.`}</div>` : ""}`;
    // depth ladder: asks above, bids below
    const asks = yesLv.slice(0, 6).reverse(), bids = bk.bids.slice(0, 6);
    const maxUsd = Math.max(1, ...asks.concat(bids).map((l) => l.price * l.size));
    const row = (l, cls) => `<div class="lvl ${cls}"><span class="mono">${cents(l.price)}</span><span class="bar"><i style="width:${Math.max(2, ((l.price * l.size) / maxUsd) * 100)}%"></i></span><span class="mono">${usd(l.price * l.size)}</span></div>`;
    ($("#depth") || {}).innerHTML = `<div class="lvl hd"><span>YES price</span><span></span><span>Size</span></div>${asks.map((l) => row(l, "ask")).join("")}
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
    const d = await api(`/api/smart?id=${encodeURIComponent(m.id)}`);
    const sm = d.smartMoney.filter((x) => x.wallets);
    el.innerHTML = `<h3>Largest holders</h3><p class="sub">The biggest wallets on each side, what they paid, and their profit on this market. ★ marks a top-200 trader this month by profit. Tap a name to check the wallet.</p>
      ${sm.length ? `<div class="action none" style="margin-bottom:14px"><b>Top traders here:</b> ${sm.map((x) => `${x.wallets} on ${esc(x.outcome)} (${Math.round(x.shares).toLocaleString("en-US")} shares)`).join(" · ")}</div>` : ""}
      <div class="holders">${d.sides.map((g) => {
        const top = g.holders.slice(0, 6);
        const max = Math.max(1, ...top.map((h) => h.shares));
        return `<div><small>${esc(g.outcome)}</small>${top.map((h) => `<a class="hrow" href="#/wallet/${h.wallet}" title="Paid ${cents(h.avgPrice)} on average · profit here ${h.pnl >= 0 ? "+" : "−"}${usd(Math.abs(h.pnl))}"><span>${h.smartRank ? `<b class="star-r">★${h.smartRank}</b> ` : ""}${esc(h.name)}</span><span class="mono">${Math.round(h.shares).toLocaleString()} <small class="${h.pnl >= 0 ? "up" : "down"}">${h.pnl >= 0 ? "+" : "−"}${usd(Math.abs(h.pnl))}</small></span><i style="width:${(h.shares / max) * 100}%"></i></a>`).join("") || `<p class="sub">No holders yet.</p>`}</div>`;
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
      <p class="lede">Buying the side that is almost sure to win at 95–99¢ and holding until it pays $1 works like a short bond. What matters is the return per year and what could still go wrong in the rules. Markets marked +4% also pay Polymarket's holding reward, already included.</p>${yieldTabs("yield")}
    </section>
    <div class="explain">
      <div><b>Return</b>What you make if it resolves your way: $1 minus the price, divided by the price.</div>
      <div><b>Per year ${tip("apr")}</b>The same return scaled to a year, so a 1% gain in 3 days compares fairly with 5% in 3 months.</div>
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
    ($("#yList") || {}).innerHTML = list.length
      ? `<div class="ytable"><div class="yrow yh"><span>Market</span><span>Buy</span><span class="r">Price</span><span class="r">Return</span><span class="r">${sameDay ? "Per day" : "Per year"}</span><span class="r">Closes in</span><span class="r">Depth</span><span>Check</span></div>
        ${list.slice(0, 80).map((r) => `<a class="yrow" href="#/m/${r.id}">
          <span class="ym"><b>${esc(r.label ? `${r.eventTitle} · ${r.label}` : r.question)}</b>${r.holdingRewards ? `<small>+4% a year holding reward included</small>` : ""}</span>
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
      ($("#fTrades") || {}).innerHTML = d.trades.length
        ? `<div class="flist">${d.trades.slice(0, 60).map((t) => `<div class="frow">
            <div class="f1">${t.id ? `<a href="#/m/${t.id}">${esc(t.title)}</a>` : `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)} ↗</a>`}<b class="mono">${usd(t.usd)}</b></div>
            <div class="f2"><span class="${leanCls(t)}">${tradeVerb(t)} at ${cents(t.price)}</span>${t.model ? `<span class="tag ${t.model === "with" ? "yes" : "no"}">${t.model === "with" ? "Agrees with Oddity" : "Against Oddity"}</span>` : ""}<span class="grow"></span><a href="${profile(t.wallet)}" target="_blank" rel="noopener" class="t-who">${esc(t.name)}</a><span class="t-when">${sinceT(t.t)}</span></div></div>`).join("")}</div>`
        : `<div class="empty slim">No trade this large in the recent feed.</div>`;
      ($("#fMarkets") || {}).innerHTML = d.markets.map((g) => {
        const share = g.total ? g.toFirst / g.total : 0.5;
        return `<div class="fm">${g.id ? `<a href="#/m/${g.id}">${esc(g.title)}</a>` : `<a href="${esc(g.url)}" target="_blank" rel="noopener">${esc(g.title)} ↗</a>`}
          <div class="lean-bar"><i style="width:${share * 100}%"></i></div><div class="lean-lbl"><span>${usd(g.toFirst)} ${esc(g.first || "Yes")}</span><span>${g.toSecond ? `${usd(g.toSecond)} ${esc(g.second || "No")}` : "nothing the other way"}</span></div></div>`;
      }).join("") || `<p class="sub">Nothing yet.</p>`;
      ($("#fMovers") || {}).innerHTML = d.movers.slice(0, 12).map((x) => `<a class="sib" href="#/m/${x.id}"><span>${esc(x.question)}</span><span class="mono ${x.change1d > 0 ? "up" : "down"}">${x.change1d > 0 ? "+" : ""}${(x.change1d * 100).toFixed(1)}</span></a>`).join("") || `<p class="sub">Quiet day so far.</p>`;
    } catch (e) {
      $("#fTrades") && (($("#fTrades") || {}).innerHTML = errorBox(e));
    }
  };
  $("#fTools").addEventListener("click", (e) => {
    const b = e.target.closest("[data-min]");
    if (!b) return;
    store.set("flowMin", Number(b.dataset.min));
    $("#fTools").querySelectorAll("[data-min]").forEach((x) => x.classList.toggle("on", x === b));
    ($("#fTrades") || {}).innerHTML = `<div class="loading">Loading trades…</div>`;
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
    ($("#wList") || {}).innerHTML = `<div class="ytable"><div class="yrow wr yh"><span>Market</span><span class="r">YES now</span><span class="r">Since added</span><span class="r">Oddity</span><span class="r">Worth / share</span><span class="r">Closes in</span><span></span></div>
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
      }).join("")}</div>
      <div class="panel" style="margin-top:24px"><h3>Price alerts</h3><p class="sub">Get a browser notification when a market's YES price crosses your level. Works while any Oddity tab is open; checked every minute.</p>
        <div class="alerts">${rows.filter((r) => r.live).map((r) => `<form class="alert-row" data-id="${esc(r.id)}"><span class="ym"><b>${esc(r.question)}</b><small>YES now ${pct(r.yes)}${w[r.id]?.alert != null ? ` · alert at ${cents(w[r.id].alert)} (${w[r.id].dir === "up" ? "rises to" : "falls to"})` : ""}</small></span><input type="number" min="1" max="99" step="0.5" placeholder="¢" value="${w[r.id]?.alert != null ? (w[r.id].alert * 100).toFixed(1) : ""}" inputmode="decimal"/><button class="btn">${w[r.id]?.alert != null ? "Update" : "Set"}</button></form>`).join("")}</div>
        <p class="sub" id="alertMsg" style="margin-top:10px"></p>
      </div>`;
    document.querySelectorAll(".alert-row").forEach((f) =>
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = f.dataset.id;
        const v = Number(f.querySelector("input").value);
        const row = rows.find((r) => r.id === id);
        const list = watchList();
        if (!list[id]) return;
        if (!v) delete list[id].alert;
        else Object.assign(list[id], { alert: v / 100, dir: v / 100 > row.yes ? "up" : "down", fired: false });
        store.set("watch", list);
        if (v && "Notification" in window && Notification.permission === "default") await Notification.requestPermission();
        $("#alertMsg").textContent = !v ? "Alert removed." : "Notification" in window && Notification.permission === "granted" ? `Alert saved: we'll notify you when YES ${v / 100 > row.yes ? "rises to" : "falls to"} ${v}¢.` : "Alert saved, but notifications are blocked in this browser. Allow them in the site settings.";
        startAlerts();
      })
    );
  } catch (e) {
    ($("#wList") || {}).innerHTML = errorBox(e);
  }
}

// Background check for watchlist price alerts while a tab is open.
let alertTimer = null;
function startAlerts() {
  const armed = () => Object.entries(watchList()).filter(([, v]) => v.alert != null && !v.fired);
  if (alertTimer || !armed().length) return;
  const tick = async () => {
    const list = armed();
    if (!list.length) return (clearInterval(alertTimer), (alertTimer = null));
    try {
      const rows = await api(`/api/watch?ids=${list.map(([id]) => encodeURIComponent(id)).join(",")}`);
      const w = watchList();
      for (const r of rows) {
        const a = w[r.id];
        if (!r.live || !a || a.alert == null || a.fired) continue;
        if ((a.dir === "up" && r.yes >= a.alert) || (a.dir === "down" && r.yes <= a.alert)) {
          a.fired = true;
          if ("Notification" in window && Notification.permission === "granted") new Notification("Oddity price alert", { body: `${r.question}\nYES is now ${pct(r.yes)} (your level ${cents(a.alert)})`, icon: "/logo.svg" });
        }
      }
      store.set("watch", w);
    } catch {}
  };
  alertTimer = setInterval(tick, 60_000);
  tick();
}

const yieldTabs = (on) => `<div class="seg" style="margin-top:22px"><a href="#/yield" class="${on === "yield" ? "on" : ""}">Near-certain</a><a href="#/rewards" class="${on === "rewards" ? "on" : ""}">Liquidity rewards</a><a href="#/settling" class="${on === "settling" ? "on" : ""}">Settling now</a></div>`;

/* ---------- liquidity & holding rewards ---------- */

async function viewRewards() {
  setNav("yield");
  loading();
  let d;
  try {
    d = await api("/api/rewards");
  } catch (e) {
    view.innerHTML = errorBox(e);
    return;
  }
  view.innerHTML = `
    <section class="head"><p class="crumb">Liquidity rewards</p>
      <h1>${title("Get paid to quote,", "not only to be right.")}</h1>
      <p class="lede">Polymarket pays a daily pool on these markets to whoever keeps limit orders resting near the middle price. Orders must be within the max distance from the middle and at least the minimum size. Quoting both sides earns more, and outside 10–90¢ only two-sided quotes count.</p>${yieldTabs("rewards")}
    </section>
    <div class="explain">
      <div><b>Daily pool ${tip("pool")}</b>USDC shared each day among qualifying makers in that market, paid at midnight UTC.</div>
      <div><b>Pool per $1K of book</b>The daily pool divided by the orders already resting there. Higher means fewer makers splitting it; a rough guide, not a promise.</div>
      <div><b>Fits now</b>Whether today's best bid and ask already sit inside the reward band. If not, your own quotes can be the tightest.</div>
    </div>
    ${d.lp.length ? `<div class="ytable rw"><div class="yrow yh"><span>Market</span><span class="r">Daily pool</span><span class="r">Max distance</span><span class="r">Min size</span><span class="r">Middle</span><span class="r">Book</span><span class="r">Per $1K</span><span>Fits now</span></div>
      ${d.lp.slice(0, 120).map((r) => `<a class="yrow" href="#/m/${r.id}"><span class="ym"><b>${esc(r.question)}</b><small>${esc(r.domain?.label || "")} · closes in ${timeLeft(r.daysLeft)}${r.twoSided ? "" : " · two-sided only"}</small></span>
        <b class="r mono">${dollars(r.daily)}</b><span class="r mono">±${r.maxSpread}¢</span><span class="r mono">${Math.round(r.minSize)} sh</span><span class="r mono">${cents(r.mid)}</span><span class="r mono">${usd(r.liquidity)}</span><span class="r mono">${r.per1k == null ? "–" : dollars(Math.min(r.per1k, 99999))}</span>
        <span>${r.fitsNow == null ? "" : `<span class="tag ${r.fitsNow ? "yes" : "amber"}">${r.fitsNow ? "Yes" : `Spread ${cents(r.spread)}`}</span>`}</span></a>`).join("")}</div>` : `<div class="empty">No market in the live scan is paying liquidity rewards right now.</div>`}
    <section class="head" style="margin-top:56px"><h2 class="h2">Holding rewards: ${pct(d.holdApr, 0)} a year</h2>
      <p class="lede">On these markets Polymarket pays a yearly reward on the value of the shares you hold, accrued hourly and paid daily. The rate is set by Polymarket and can change. It stacks on top of any profit at resolution.</p>
    </section>
    ${srcNote(SRC.scan + " Reward terms are set by Polymarket and can change.")}
    ${d.holding.length ? `<div class="list hold">${d.holding.slice(0, 60).map((r) => `<a class="sib" href="#/m/${r.id}"><span>${esc(r.question)}</span><span class="mono">${pct(r.yes)} · ${timeLeft(r.daysLeft)}</span></a>`).join("")}</div>` : `<div class="empty">No holding-reward markets in the live scan right now.</div>`}`;
}

/* ---------- settling now ---------- */

async function viewSettling() {
  setNav("yield");
  loading();
  const rows = await api("/api/settling").catch((e) => ({ error: e }));
  const label = (r) => (r.disputed ? ["Disputed", "no"] : /proposed/.test(r.oracle || "") ? ["Result proposed", "amber"] : r.oracle ? [r.oracle, ""] : ["Past end date", ""]);
  view.innerHTML = `
    <section class="head"><p class="crumb">Settling now</p>
      <h1>${title("Finished, but not paid yet.", "The last cents live here.")}</h1>
      <p class="lede">Markets past their end date or with a result proposed on the UMA oracle. Once a result is proposed there is a challenge window; if nobody disputes, it pays out. The leading side often still trades a few cents under $1. Disputed results take longer and can flip, so treat those as real risk.</p>${yieldTabs("settling")}
    </section>
    ${rows.error ? errorBox(rows.error) : rows.length ? `<div class="ytable st"><div class="yrow yh"><span>Market</span><span>Status</span><span class="r">YES now</span><span>Leader</span><span class="r">Leader costs</span><span class="r">Left on table ${tip("leftover")}</span><span class="r">Ended</span></div>
      ${rows.map((r) => {
        const [t, c] = label(r);
        return `<a class="yrow" href="#/m/${r.id}"><span class="ym"><b>${esc(r.question)}</b><small>${esc(r.domain?.label || "")}${r.acceptingOrders ? "" : " · order book closed"}</small></span>
          <span><span class="tag ${c}">${esc(t)}</span></span><span class="r mono">${pct(r.yes)}</span><span><span class="tag ${r.leader === "YES" ? "yes" : "no"}">${r.leader}</span></span>
          <span class="r mono">${cents(r.leaderPrice)}</span><span class="r mono ${r.leftOver >= 0.01 ? "up" : ""}">${r.leftOver == null ? "–" : cents(Math.max(0, r.leftOver))}</span><span class="r mono">${r.endedAgo != null ? `${timeLeft(r.endedAgo)} ago` : "–"}</span></a>`;
      }).join("")}</div>` : `<div class="empty">Nothing is waiting on a result right now.</div>`}
    ${srcNote(SRC.scan + " Oracle status from UMA via Polymarket.")}`;
}

/* ---------- traders & wallets ---------- */

const PERIOD_L = { day: "Today", week: "This week", month: "This month", all: "All time" };
const CAT_L = { overall: "All", politics: "Politics", crypto: "Crypto", economics: "Economy", tech: "Tech", culture: "Culture", finance: "Finance", weather: "Weather", sports: "Sports" };

async function viewTraders() {
  setNav("traders");
  const f = Object.assign({ period: "week", category: "overall", sort: "pnl" }, store.get("tradersF", {}));
  const mine = store.get("myWallet", "");
  view.innerHTML = `
    <section class="head"><p class="crumb">Traders</p>
      <h1>${title("Who is actually making money,", "and what they hold.")}</h1>
      <p class="lede">Polymarket's own profit leaderboard, the biggest single wins, and a full check of any wallet: value, profit split into trading, rewards and fees, every open position scored against Oddity's price, and winnings waiting to be claimed.</p>
    </section>
    <form class="search" id="walletSearch"><input id="wq" placeholder="Paste a Polymarket wallet (0x…) to check it" value="${esc(mine)}" autocomplete="off" spellcheck="false" aria-label="Wallet address"/><button class="btn dark">Check wallet</button></form>
    <div class="toolbar" id="tTools" style="margin-top:22px">
      <div class="seg mini">${Object.entries(PERIOD_L).map(([k, l]) => `<button class="${f.period === k ? "on" : ""}" data-period="${k}">${l}</button>`).join("")}</div>
      ${Object.entries(CAT_L).map(([k, l]) => `<button class="chip sm ${f.category === k ? "on" : ""}" data-cat="${k}">${l}</button>`).join("")}
      <span class="spacer"></span>
      <div class="seg mini">${[["pnl", "By profit"], ["volume", "By volume"]].map(([k, l]) => `<button class="${f.sort === k ? "on" : ""}" data-sort="${k}">${l}</button>`).join("")}</div>
    </div>
    <div class="flow"><div class="panel" id="lb"><div class="loading">Loading the leaderboard…</div></div><div class="panel" id="wins"><div class="loading">Loading big wins…</div></div></div>
    ${srcNote(SRC.data)}`;
  $("#walletSearch").addEventListener("submit", (e) => {
    e.preventDefault();
    const a = $("#wq").value.trim();
    if (a) location.hash = `#/wallet/${a}`;
  });
  $("#tTools").addEventListener("click", (e) => {
    const b = e.target.closest("[data-period],[data-cat],[data-sort]");
    if (!b) return;
    if (b.dataset.period) f.period = b.dataset.period;
    if (b.dataset.cat) f.category = b.dataset.cat;
    if (b.dataset.sort) f.sort = b.dataset.sort;
    store.set("tradersF", f);
    viewTraders();
  });
  api(`/api/traders?period=${f.period}&category=${f.category}&sort=${f.sort}`)
    .then((rows) => {
      ($("#lb") || {}).innerHTML = `<h3>Leaderboard · ${PERIOD_L[f.period]} · ${CAT_L[f.category]}</h3><p class="sub">Profit and volume over the period. Return is profit divided by volume traded: high return on low volume often means a few big bets, not a repeatable edge.</p>
        <div class="ytable lbt"><div class="yrow yh"><span>#</span><span>Trader</span><span class="r">Profit</span><span class="r">Volume</span><span class="r">Return</span></div>
        ${rows.map((r) => `<a class="yrow" href="#/wallet/${esc(r.wallet)}"><span class="mono">${r.rank}</span><span class="ym"><b>${esc(r.name)}${r.verified ? " ✓" : ""}</b><small class="mono">${r.wallet.slice(0, 6)}…${r.wallet.slice(-4)}</small></span><b class="r mono ${r.pnl >= 0 ? "up" : "down"}">${r.pnl >= 0 ? "+" : "−"}${usd(Math.abs(r.pnl))}</b><span class="r mono">${usd(r.volume)}</span><span class="r mono">${r.roi == null ? "–" : pct(r.roi)}</span></a>`).join("")}</div>`;
    })
    .catch((e) => (($("#lb") || {}).innerHTML = errorBox(e)));
  api(`/api/wins?period=${f.period === "day" ? "week" : f.period}&category=${f.category}`)
    .then((rows) => {
      ($("#wins") || {}).innerHTML = `<h3>Biggest single wins</h3><p class="sub">Largest profits on one market that resolved ${f.period === "all" ? "ever" : f.period === "month" ? "this month" : "this week"}.</p>
        ${rows.map((r) => `<div class="fm"><a href="#/wallet/${esc(r.wallet)}">${esc(r.name)}</a><div class="f2"><span class="grow">${esc(r.title)}</span><b class="mono up">+${usd(r.pnl)}</b></div><div class="f2 sub"><span>Staked ${usd(r.staked)} → paid ${usd(r.paid)}${r.multiple ? ` (${r.multiple.toFixed(1)}×)` : ""}</span></div></div>`).join("") || `<p class="sub">No resolved wins in this window.</p>`}`;
    })
    .catch((e) => (($("#wins") || {}).innerHTML = errorBox(e)));
}

function pnlChart(series) {
  if (series.length < 2) return `<div class="empty slim">Not enough history for a chart yet.</div>`;
  const W = 640, H = 160, pad = 6;
  const v = series.map((p) => p.pnl);
  const lo = Math.min(0, ...v), hi = Math.max(0, ...v), span = hi - lo || 1;
  const x = (i) => pad + (i / (series.length - 1)) * (W - pad * 2);
  const y = (val) => pad + (1 - (val - lo) / span) * (H - pad * 2);
  const d = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.pnl).toFixed(1)}`).join("");
  const up = v.at(-1) >= v[0];
  return `<svg class="pnl" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Profit over the last month"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="zero"/><path d="${d}" class="${up ? "up" : "down"}"/></svg>
    <div class="meta"><span>30 days ago <b>${usd(v[0])}</b></span><span>Now <b>${usd(v.at(-1))}</b></span><span>Change <b class="${up ? "up" : "down"}">${up ? "+" : "−"}${usd(Math.abs(v.at(-1) - v[0]))}</b></span></div>`;
}

async function viewWallet(addr) {
  setNav("traders");
  loading("Reading the wallet…");
  let d;
  try {
    d = await api(`/api/wallet?address=${encodeURIComponent(addr)}`);
  } catch (e) {
    view.innerHTML = `<section class="head"><p class="crumb"><a href="#/traders">← Traders</a></p><h1>Wallet not found</h1></section>${errorBox(e)}`;
    return;
  }
  const mine = store.get("myWallet", "") === d.wallet;
  const P = d.pnl;
  const signed = (x) => `${x >= 0 ? "+" : "−"}${usd(Math.abs(x))}`;
  const holdTag = (p) => (p.holdEdge == null ? `<span class="tag">Not priced</span>` : p.holdEdge >= 0.02 ? `<span class="tag yes" title="Oddity gives this side ${pct(p.oddityWin)} vs a price of ${cents(p.price)}">Hold · +${cents(p.holdEdge)}</span>` : p.holdEdge <= -0.02 ? `<span class="tag no" title="Oddity gives this side ${pct(p.oddityWin)} vs a price of ${cents(p.price)}">Sell · ${cents(p.holdEdge)}</span>` : `<span class="tag">Fair</span>`);
  view.innerHTML = `
    <section class="head"><p class="crumb"><a href="#/traders">← Traders</a><span>·</span><a class="link" href="${profile(d.wallet)}" target="_blank" rel="noopener">Polymarket profile ↗</a><span>·</span><button class="addr mono" data-copy="${d.wallet}" data-msg="Address copied" title="Copy address">${d.wallet.slice(0, 6)}…${d.wallet.slice(-4)} ⧉</button></p>
      <h1>${title(esc(d.name), `${signed(P.total)} all time.`)}</h1>
      <p class="lede">${d.monthRank ? `#${d.monthRank} by profit this month. ` : ""}${d.trades.toLocaleString("en-US")} trades since ${d.joined ? new Date(d.joined * 1000).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "–"}. Every open position below is checked against Oddity's own price.</p>
      <div class="head-act"><button class="btn" id="mineBtn">${mine ? "✓ Saved as my wallet" : "Save as my wallet"}</button></div>
    </section>
    ${d.redeemValue > 0.5 ? `<div class="action yes" style="margin-bottom:20px"><b>${dollars(d.redeemValue)} is waiting to be claimed</b> on ${d.redeemable.length} resolved ${d.redeemable.length === 1 ? "market" : "markets"}. Claim it from the Polymarket portfolio page.</div>` : ""}
    <div class="stats four">
      <div class="stat"><b>${usd(d.value)}</b><span>open positions value</span></div>
      <div class="stat"><b class="${P.trading >= 0 ? "up" : "down"}">${signed(P.trading)}</b><span>profit from trading</span></div>
      <div class="stat"><b>${usd(P.rewards + P.rebates + P.holdingYield)}</b><span>rewards, rebates and holding yield</span></div>
      <div class="stat"><b>${d.scored ? `${d.agree} / ${d.disagree}` : "–"}</b><span>positions Oddity would hold / sell (of ${d.scored} priced)</span></div>
    </div>
    <div class="detail">
      <div>
        <div class="panel"><h3>Open positions</h3><p class="sub">Hold means Oddity gives that side a higher chance than today's price by 2¢ or more; Sell means lower. ${d.endingSoon ? `${d.endingSoon} close within 3 days.` : ""}</p>
          ${d.positions.length ? `<div class="ytable pos"><div class="yrow yh"><span>Market</span><span>Side</span><span class="r">Paid</span><span class="r">Now</span><span class="r">Value</span><span class="r">Profit</span><span>Oddity ${tip("holdEdge")}</span></div>
          ${d.positions.slice(0, 120).map((p) => `<a class="yrow" href="${p.marketId ? `#/m/${p.marketId}` : esc(p.url)}" ${p.marketId ? "" : `target="_blank" rel="noopener"`}><span class="ym"><b>${esc(p.title)}</b><small>${Math.round(p.shares).toLocaleString("en-US")} shares${p.end ? ` · ends ${esc(p.end.slice(0, 10))}` : ""}</small></span><span><span class="tag ${p.outcomeIndex === 0 ? "yes" : "no"}">${esc(p.outcome)}</span></span><span class="r mono">${cents(p.avgPrice)}</span><span class="r mono">${cents(p.price)}</span><span class="r mono">${usd(p.value)}</span><span class="r mono ${p.pnl >= 0 ? "up" : "down"}">${signed(p.pnl)}</span><span>${holdTag(p)}</span></a>`).join("")}</div>` : `<div class="empty slim">No open positions.</div>`}
        </div>
      </div>
      <div>
        <div class="panel"><h3>Profit, last 30 days</h3>${pnlChart(d.series)}</div>
        <div class="panel"><h3>Where the profit came from</h3><p class="sub">All time, as Polymarket reports it.</p>
          <dl class="kv"><dt>Trading (bought and sold)</dt><dd class="${P.trading >= 0 ? "up" : "down"}">${signed(P.trading)}</dd><dt>Still open (not realised)</dt><dd class="${P.unrealized >= 0 ? "up" : "down"}">${signed(P.unrealized)}</dd><dt>Liquidity rewards</dt><dd>${usd(P.rewards)}</dd><dt>Maker and taker rebates</dt><dd>${usd(P.rebates)}</dd><dt>Holding rewards</dt><dd>${usd(P.holdingYield)}</dd><dt>Fees paid</dt><dd>${usd(Math.abs(P.fees))}</dd><dt>Volume traded</dt><dd>${usd(P.volume)}</dd><dt>Biggest single win</dt><dd>${usd(d.biggestWin)}</dd><dt>Total</dt><dd><b>${signed(P.total)}</b></dd></dl>
        </div>
        ${d.redeemable.length ? `<div class="panel"><h3>Ready to claim</h3>${d.redeemable.slice(0, 20).map((p) => `<div class="sib"><span>${esc(p.title)} · ${esc(p.outcome)}</span><span class="mono">${dollars(p.value)}</span></div>`).join("")}</div>` : ""}
      </div>
    </div>`;
  document.title = `${d.name} · Wallet · Oddity`;
  view.insertAdjacentHTML("beforeend", srcNote(SRC.data + " Oddity columns use our own prices."));
  $("#mineBtn").addEventListener("click", () => {
    store.set("myWallet", mine ? "" : d.wallet);
    toast(mine ? "Removed as your wallet" : "Saved as your wallet");
    viewWallet(addr);
  });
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
    <section class="hero" aria-label="Oddity">
      <canvas id="field" aria-hidden="true"></canvas>
      <div class="hero-copy" id="heroCopy">
        <h1>${title("Read the odds", "before you take them.")}</h1>
        <p class="hero-sub">Oddity prices every live Polymarket market, shows where the crowd is off after trading costs, and sizes the trade.</p>
        <div class="cta-wrap"><a class="cta" href="#/board">Open the board</a></div>
      </div>
      <div class="strip" id="strip">${stripItems(s)}</div>
    </section>

    <div class="wrap">
      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Most prices are right.", "We look for the one that isn't.")}</h2>
          <p>Four quarters, three where they should be, one off the scale. That is the market most days, and that one quarter is what Oddity is built to find, seal, and answer for.</p>
        </div>
        <div class="steps">
          <div class="step"><small>01 · Read</small><h3>Every market, every three minutes</h3><p>Each live Polymarket market is priced and compared with what you would actually pay. Only a gap bigger than the cost of trading makes the board.</p><p class="live">${s?.markets?.toLocaleString() ?? "–"} markets read in the last scan</p></div>
          <div class="step"><small>02 · Seal</small><h3>Written down before the result</h3><p>Every hour every forecast is hashed into one fingerprint. When the market settles it is scored against the market price at that same moment. Nothing can be edited after.</p><p class="live">${s?.ledger?.epochs ?? "–"} hourly seals so far</p></div>
          <div class="step"><small>03 · Earn</small><h3>Each model earns its weight</h3><p>The record decides how much each model is allowed to say. A model that beats the market speaks at full weight; one that hasn't yet is turned down until it does.</p><p class="live" id="weightsLive">Weights from the settled record</p></div>
        </div>
      </section>

      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Right now,", "the widest gaps.")}</h2>
          <p>Markets where our odds beat the price you can actually buy at, by more than the cost of trading. <a class="link" href="#/board">All ${s?.gaps ?? ""} gaps →</a></p>
        </div>
        <div class="grid three" id="topGaps"><div class="loading">Loading markets…</div></div>
      </section>

      <section class="band rv">
        <div class="band-head">
          <h2 class="h2">${title("Thirteen ways", "to read a market.")}</h2>
          <p>Each one answers a single question before you trade. Counts are live from the last scan.</p>
        </div>
        <div class="readings">
          ${[
            ["#/today", "Today", "What happened since yesterday? Settled calls and who was closer, what closes next, the widest gaps.", s?.gaps != null ? "24h" : null, "in one read"],
            ["#/board", "Price gaps", "Is the price wrong? Crypto prices from live spot and volatility; every other topic from four order-book signals.", s?.gaps, "worth trading"],
            ["#/slate", "Slate", "How much on each? Several picks sized together, shrunk when they share a topic, capped as a whole.", "8", "picks max"],
            ["#/yield", "Yield", "Which near-certain outcomes pay the most per year, and which ones have rules that could still bite?", s?.yields, "this month"],
            ["#/rewards", "Liquidity rewards", "Which markets pay you just to keep limit orders resting near the middle, and how crowded is each pool?", s?.lpRewards, "paying daily"],
            ["#/settling", "Settling now", "Which markets are finished but not paid, and what is left on the table before $1?", s?.settling, "awaiting result"],
            ["#/flow", "Flow", "Where is the big money going? Every large trade, the markets drawing the most size, and the day's biggest moves.", "Live", "large trades"],
            ["#/traders", "Traders", "Who is actually making money? The leaderboard, the biggest wins, and a full check of any wallet against our prices.", "Top 50", "per period"],
            ["#/ladders", "Ladder breaks", "Is a harder outcome priced above an easier one? Then buying both sides locks a profit.", s?.ladderBreaks, "locked pairs"],
            ["#/negrisk", "Outcome sums", "Do the outcomes of one event add up to $1? Full sets under $1, bids over $1, and the odds left for someone unlisted.", s?.negriskArbs, "set arbs"],
            ["#/traps", "Trap radar", "How can this market catch you out? Rule wording, clock cutoffs, single-exchange candles, thin books, scored 0–98.", s?.traps, "high risk"],
            ["#/fineprint", "Fine print", "Does the rule say what the headline says? Announcements, revisions, disputed oracle results.", s?.fineFlags, "read first"],
            ["#/record", "Track record", "Were we right before? Every forecast is sealed hourly and scored against the market when it settles.", s?.ledger?.forecasts?.toLocaleString(), "sealed"],
          ]
            .map(([h, t, p, n, l], i) => `<a class="reading" href="${h}"><span class="ix">${String(i + 1).padStart(2, "0")}</span><h3>${t}</h3><p>${p}</p><span class="count">${n ?? "–"}<small>${l}</small></span><span class="arr" aria-hidden="true">→</span></a>`)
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
      ($("#topGaps") || {}).innerHTML = rows.length ? rows.map(marketCard).join("") : `<div class="empty" style="grid-column:1/-1">No market is off by more than the trading cost right now. The board refreshes every 3 minutes.</div>`;
    })
    .catch((e) => (($("#topGaps") || {}).innerHTML = errorBox(e)));
  api("/api/record")
    .then((r) => {
      const f = (v) => (v == null ? "–" : v.toFixed(3));
      const cells = $("#proof").children;
      cells[2].innerHTML = `<b>${r.settled}</b><span>settled and scored · ${r.pending} open</span>`;
      const w = r.models || {};
      const name = { "price-path": "Price", actuarial: "Order-book", "ai-read": "AI panel" };
      ($("#weightsLive") || {}).textContent = Object.keys(name).filter((k) => w[k]).map((k) => [k, w[k]]).map(([k, v]) => `${name[k]} ${Math.round(v.weight * 100)}%`).join(" · ") || "Weights from the settled record";
      cells[3].innerHTML = `<b>${r.settled ? `${f(r.modelBrier)}<span style="font-size:.5em;color:var(--soft)"> / ${f(r.crowdBrier)}</span>` : "–"}</b><span>our Brier / market Brier (lower wins)</span>`;
    })
    .catch(() => {});
}

/* ---------- live status ---------- */

function renderLive() {
  const el = $("#live");
  if (!el) return;
  const s = summary;
  const age = s?.scannedAt ? (Date.now() - s.scannedAt) / 1000 : null;
  const state = !s ? "off" : s.error && age != null && age > 420 ? "late" : age == null ? "off" : age > 420 ? "late" : "ok";
  el.className = `live ${state}`;
  el.querySelector("span").textContent = state === "off" ? "Connecting…" : state === "late" ? `Data delayed · ${ago(s.scannedAt)}` : `Live · ${age < 60 ? `${Math.round(age)}s` : `${Math.round(age / 60)} min`} ago`;
  el.title = s?.scannedAt ? `Last full scan of ${s.markets?.toLocaleString() ?? "–"} markets at ${new Date(s.scannedAt).toLocaleTimeString()}. Prices refresh every 3 minutes.` : "Waiting for the first market scan";
}
setInterval(renderLive, 1000);

function flashNum(el, txt, up) {
  el.textContent = txt;
  el.classList.remove("flash-up", "flash-down");
  void el.offsetWidth;
  el.classList.add(up ? "flash-up" : "flash-down");
}

const modelName = (id) => {
  const m = String(id || "");
  if (/^claude/i.test(m)) return m.replace(/^claude-/i, "Claude ").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/\b\w/g, (c) => c.toUpperCase());
  if (/nemotron/i.test(m)) return "NVIDIA Nemotron";
  return m.split("/").pop();
};

/* ---------- toasts ---------- */

function toast(msg) {
  const box = $("#toasts");
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add("in"));
  setTimeout(() => (t.classList.remove("in"), setTimeout(() => t.remove(), 300)), 2400);
}

/* ---------- glossary tooltips and source notes ---------- */

const GLOSS = {
  edge: "Our probability minus the price you would pay. +5¢ means each $1 share is worth 5¢ more than it costs, if our odds are right.",
  spread: "The gap between the best price to buy (ask) and to sell (bid). Crossing it is the cost of trading right away.",
  kelly: "Quarter-Kelly: a quarter of the bet size that grows a bankroll fastest when the odds are right. Smaller, steadier, and safer when the odds are a bit off.",
  shrink: "Picks on the same topic tend to win or lose together, so each is cut by 1 ÷ √(how many share that topic).",
  trap: "0 to 98. Each high-risk trap in the rules or the order book adds 38, medium 22, low 10.",
  depth: "Dollars of orders resting in the book. Thin books move a lot when you trade.",
  apr: "The return scaled to a year, so a 1% gain in 3 days compares fairly with 5% in 3 months.",
  model: "Price model: crypto price markets from the live coin price and volatility. Order-book: the crowd price corrected by four capped signals. AI panel: a researched three-role read.",
  confidence: "How much we trust the calibrated price: higher with a deeper book and tighter spread.",
  pool: "USDC shared each day among makers whose resting orders qualify in that market.",
  leftover: "What the leading side still costs below $1. Small, but it is what you earn if the proposed result stands.",
  fee: "Polymarket charges takers rate × price × (1 − price) per share on some markets. It is already taken out of the edge shown here.",
  holdEdge: "Oddity's chance for that side minus today's price. Hold when we rate it 2¢ or more above the price, Sell when 2¢ or more below.",
};
const tip = (k) => `<button type="button" class="tip" aria-label="What is this?" data-tip="${esc(GLOSS[k] || k)}">i</button>`;
const srcNote = (t) => `<p class="srcnote">${t}</p>`;
const SRC = {
  scan: "Source: Polymarket Gamma markets and order books, scanned every 3 minutes. Crypto spot from Coinbase.",
  book: "Source: live Polymarket CLOB order book, refreshed every 15 seconds.",
  data: "Source: Polymarket Data API (public), cached up to 5 minutes.",
  chain: "Source: Robinhood Chain (4663), read directly. Nothing to sign.",
};

/* ---------- tables: sort, sticky header, show more; copy buttons ---------- */

const cellNum = (el) => {
  const t = (el?.textContent || "").trim().replace(/[,\s]/g, "");
  const m = t.match(/^([+\-−]?)\$?([\d.]+)([KMk]?)/);
  if (!m) return null;
  let v = parseFloat(m[2]) * (m[3] === "M" ? 1e6 : /k/i.test(m[3]) ? 1e3 : 1);
  if (m[1] === "-" || m[1] === "−") v = -v;
  if (/min$/.test(t)) v /= 1440;
  else if (/h$|hago$/.test(t)) v /= 24;
  return v;
};
function enhance(root) {
  root.querySelectorAll(".ytable:not([data-x])").forEach((tb) => {
    tb.dataset.x = "1";
    const head = tb.querySelector(".yh");
    const rows = () => [...tb.children].filter((r) => r.classList.contains("yrow") && !r.classList.contains("yh"));
    if (head) {
      [...head.children].forEach((h, i) => {
        if (!h.textContent.trim() || h.textContent.trim() === "#") return;
        h.classList.add("sortable");
        h.tabIndex = 0;
        h.setAttribute("role", "button");
        const go = () => {
          const dir = h.dataset.dir === "desc" ? "asc" : "desc";
          head.querySelectorAll(".sortable").forEach((x) => delete x.dataset.dir);
          h.dataset.dir = dir;
          const list = rows();
          list.sort((a, b) => {
            const A = a.children[i], B = b.children[i];
            const na = cellNum(A), nb = cellNum(B);
            const c = na != null && nb != null ? na - nb : (A?.textContent || "").localeCompare(B?.textContent || "");
            return dir === "desc" ? -c : c;
          });
          list.forEach((r, k) => (tb.appendChild(r), r.classList.toggle("more-hidden", tb.dataset.open !== "1" && k >= 40)));
        };
        h.addEventListener("click", go);
        h.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
      });
    }
    const list = rows();
    if (list.length > 40) {
      list.forEach((r, k) => r.classList.toggle("more-hidden", k >= 40));
      const b = document.createElement("button");
      b.className = "btn more-btn";
      b.textContent = `Show all ${list.length}`;
      b.addEventListener("click", () => {
        tb.dataset.open = "1";
        tb.querySelectorAll(".more-hidden").forEach((r) => r.classList.remove("more-hidden"));
        b.remove();
      });
      tb.after(b);
    }
  });
  root.querySelectorAll("pre.code:not([data-x])").forEach((pre) => {
    pre.dataset.x = "1";
    const b = document.createElement("button");
    b.className = "copy";
    b.textContent = "Copy";
    b.addEventListener("click", () => copyText(pre.textContent.trim(), "Copied to clipboard"));
    pre.appendChild(b);
  });
}
function copyText(t, msg = "Copied") {
  navigator.clipboard?.writeText(t).then(() => toast(msg), () => toast("Copy failed"));
}
new MutationObserver(() => enhance(view)).observe(view, { childList: true, subtree: true });
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-copy]");
  if (c) (e.preventDefault(), copyText(c.dataset.copy, c.dataset.msg || "Copied"));
});

/* ---------- command palette (⌘K) ---------- */

const PAGES = [
  ["#/today", "Today", "What settled, what closes next, the widest gaps"],
  ["#/board", "Price gaps", "Where our odds beat the price"], ["#/slate", "Slate", "Size several bets together"], ["#/flow", "Flow", "Large trades and movers"],
  ["#/yield", "Yield", "Near-certain outcomes per year"], ["#/rewards", "Liquidity rewards", "Markets that pay makers"], ["#/settling", "Settling now", "Finished, not paid yet"],
  ["#/ladders", "Ladder breaks", "Locked-profit pairs"], ["#/baskets", "Baskets", "Every outcome under $1"], ["#/negrisk", "Outcome sums", "Multi-outcome events vs $1"],
  ["#/traps", "Trap radar", "Rule and book hazards, scored"], ["#/fineprint", "Fine print", "Rule wording and oracle"], ["#/record", "Track record", "Sealed and scored forecasts"],
  ["#/traders", "Traders", "Leaderboard and biggest wins"], ["#/watch", "Watchlist", "Your starred markets and alerts"], ["#/method", "How it works", "Method, sources and limits"], ["#/agents", "Agents & API", "MCP, CLI, JSON API, $ODDS"],
];
let kpMarkets = null;
let kpSel = 0;
let kpItems = [];
async function kpLoad() {
  if (kpMarkets) return;
  kpMarkets = [];
  try {
    kpMarkets = await api("/api/board?limit=200");
  } catch {}
  kpRender();
}
function kpRender() {
  const q = $("#kpq").value.trim();
  const ql = q.toLowerCase();
  const items = [];
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) items.push({ h: `#/wallet/${q}`, t: "Check this wallet", d: `${q.slice(0, 8)}…${q.slice(-6)}`, k: "Wallet" });
  if (/polymarket\.com\//i.test(q)) items.push({ h: `#/find/${encodeURIComponent(q)}`, t: "Read this Polymarket link", d: q.replace(/^https?:\/\//, "").slice(0, 60), k: "Link" });
  const norm = (t) => t.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\$/g, "").replace(/(\d+(?:\.\d+)?)\s*([kmb])\b/g, (_, n, u) => String(Math.round(Number(n) * { k: 1e3, m: 1e6, b: 1e9 }[u])));
  const words = norm(ql).split(/\s+/).filter(Boolean);
  const match = (str) => { const h = norm(str); return words.every((w) => h.includes(w)); };
  for (const [h, t, d] of PAGES) if (!q || match(`${t} ${d}`)) items.push({ h, t, d, k: "Page" });
  if (q) {
    for (const m of (kpMarkets || []).filter((m) => match(`${m.question} ${m.eventTitle}`)).slice(0, 8)) items.push({ h: `#/m/${m.id}`, t: m.question, d: `YES ${pct(m.yes)}${m.fair != null ? ` · Oddity ${pct(m.fair)}` : ""}`, k: "Market" });
    if (!/^0x/.test(q)) items.push({ h: `#/find/${encodeURIComponent(q)}`, t: `Search every live market for “${q}”`, d: "Includes markets outside the board", k: "Search" });
  }
  kpItems = items.slice(0, 14);
  kpSel = Math.min(kpSel, Math.max(0, kpItems.length - 1));
  ($("#kpl") || {}).innerHTML = kpItems.map((it, i) => `<a class="kp-i ${i === kpSel ? "on" : ""}" href="${esc(it.h)}" role="option" aria-selected="${i === kpSel}"><span class="kp-k">${it.k}</span><span class="kp-t"><b>${esc(it.t)}</b><small>${esc(it.d)}</small></span></a>`).join("") || `<p class="sub" style="padding:14px 16px">Nothing found.</p>`;
}
function kpOpen() {
  $("#kp").hidden = false;
  $("#kpq").value = "";
  kpSel = 0;
  kpRender();
  kpLoad();
  setTimeout(() => $("#kpq").focus(), 10);
}
function kpClose() {
  $("#kp").hidden = true;
}
$("#kbtn").addEventListener("click", kpOpen);
$("#kpq").addEventListener("input", () => ((kpSel = 0), kpRender()));
$("#kp").addEventListener("click", (e) => {
  if (e.target.id === "kp") kpClose();
  if (e.target.closest(".kp-i")) kpClose();
});
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    return $("#kp").hidden ? kpOpen() : kpClose();
  }
  if ($("#kp").hidden) {
    if (e.key === "/" && !/input|textarea/i.test(document.activeElement?.tagName || "")) (e.preventDefault(), kpOpen());
    return;
  }
  if (e.key === "Escape") kpClose();
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    kpSel = (kpSel + (e.key === "ArrowDown" ? 1 : -1) + kpItems.length) % Math.max(1, kpItems.length);
    kpRender();
    $("#kpl .kp-i.on")?.scrollIntoView({ block: "nearest" });
  }
  if (e.key === "Enter" && kpItems[kpSel]) {
    e.preventDefault();
    location.hash = kpItems[kpSel].h.slice(1);
    kpClose();
  }
});

/* ---------- how it works ---------- */

function viewMethod() {
  setNav("method");
  view.innerHTML = `
    <section class="head"><p class="crumb">How it works</p>
      <h1>${title("What Oddity does,", "and what it can't.")}</h1>
      <p class="lede">Every number on this site comes from public data and a method written down on this page. Nothing here is a promise or financial advice: a price gap is a disagreement with the crowd, and the crowd is sometimes right.</p>
    </section>
    <div class="method">
      <nav class="method-toc" aria-label="On this page">${["Data", "Crypto price model", "Order-book signals", "AI panel", "Trade sizing", "Arbitrage", "Risk checks", "Sealed record", "Limits"].map((x, i) => `<a href="#m${i}" data-scroll="m${i}">${String(i + 1).padStart(2, "0")} ${x}</a>`).join("")}</nav>
      <div class="method-body">
        <section id="m0"><h3>01 Data</h3><p>Every 3 minutes we read about 2,400 live Polymarket markets (sports excluded) from the Gamma API, with best bid, best ask, volume and depth. Order books, trades, holders and wallets come from Polymarket's CLOB and public Data API. Crypto spot prices and volatility come from Coinbase. Nothing requires a login, and we never hold funds.</p></section>
        <section id="m1"><h3>02 Crypto price model</h3><p>For markets like “Will Bitcoin reach $100K by Friday”, we compute the chance from the live price, realised volatility over 12 and 300 days, and the time left. “Touch” markets use the chance of hitting the level at any moment; “close” markets use where the price finishes. A 10% weight on violent moves keeps the tails honest.</p></section>
        <section id="m2"><h3>03 Order-book signals</h3><p>Every other topic gets the crowd price corrected by four signals, each capped so none can move it far: where the live book's middle sits versus the last print (±4.5 pts), the longshot and lock-up bias (−6.5 to +7.5), partial reversal of a sharp 24h move on a busy, thin book (±8.5), and sibling outcomes that should add to 100% (±5.5). We call a trade only when the total move is at least 2.2 points and still worth more than 1¢ after paying half the spread. Markets closing within 6 hours are skipped.</p></section>
        <section id="m3"><h3>04 AI panel</h3><p>On request, and for the two strongest non-crypto gaps each hour, three roles read a market in turn: a base-rate analyst who checks how often events like this happen, a trap devil who reads the rules, and a chief forecaster who gives the final probability and what would prove it wrong. Each read says which model wrote it and whether it searched the web. On the board the read counts at its earned weight (see Sealed record). Every figure the analyst quotes is checked against the live market data, and the match rate is shown.</p></section>
        <section id="m4"><h3>05 Trade sizing</h3><p>Single trades use quarter-Kelly, capped at 10% of the bankroll. A slate sizes up to 8 picks together: each is shrunk by 1 ÷ √k when k picks share a topic, then the whole slate is scaled to your cap (55% by default), and the rest stays in cash. The order-book walk on each market shows the real average price for your size.</p></section>
        <section id="m5"><h3>06 Arbitrage</h3><p>Ladder breaks: a harder outcome priced above an easier one, so YES on the easier plus NO on the harder costs under $1 and pays at least $1. Baskets and outcome sums: in events where exactly one outcome wins, every YES together should cost $1; when the asks add to less, or the bids to more, there is a locked profit before fees.</p></section>
        <section id="m6"><h3>07 Risk checks</h3><p>Rule text is scanned for wording that has caught traders before: announcement versus release, judgement-based resolution, exact clock cutoffs, single-exchange candles, first print only, cancellation means NO, and late clarifications. The book adds wide spreads, thin depth, headline churn and long lock-ups. Each market gets a trap score from 0 to 98. UMA oracle proposals and disputes are shown as they happen.</p></section>
        <section id="m7"><h3>08 Sealed record</h3><p>Each hour every live forecast is hashed into a Merkle tree and its root is stored. When a market settles, the last forecast made at least an hour before close is scored with the Brier score, next to the market price at the same moment. Anyone can check a forecast against its root in the browser on the Track record page.</p><p><b>Earned weight.</b> The record also sets how much each model counts. Every time a market settles, Oddity re-scores each model's past moves away from the market price and keeps the share of that move that would have scored best: 100% when a model beats the market, less when it doesn't yet. A model with fewer than 40 settled forecasts keeps its starting weight (100% for the price and order-book models, 25% for the AI panel). The weights in use are on the Track record page, and each market page shows the one applied.</p></section>
        <section id="m8"><h3>09 Limits</h3><p>Gamma's best bid and ask can lag the live book by a few cents; market pages show the live book. The order-book signals are rules of thumb about crowd behaviour, not a forecast of the event itself. Fees, rule changes and oracle disputes can turn a gap into a loss. Trade only what you can afford to lose.</p></section>
        ${srcNote("Independent tool. Not affiliated with Polymarket, Coinbase or Robinhood. Not financial advice.")}
      </div>
    </div>`;
  view.querySelectorAll("[data-scroll]").forEach((a) => a.addEventListener("click", (e) => (e.preventDefault(), document.getElementById(a.dataset.scroll).scrollIntoView({ behavior: "smooth", block: "start" }))));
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
  const TITLES = { today: "Today", board: "Price gaps", yield: "Yield", rewards: "Liquidity rewards", settling: "Settling now", flow: "Flow", traders: "Traders", wallet: "Wallet", watch: "Watchlist", ladders: "Ladder breaks", baskets: "Baskets", negrisk: "Outcome sums", slate: "Slate", fineprint: "Fine print", traps: "Trap radar", record: "Track record", agents: "Agents & API", method: "How it works", find: "Search" };
  document.title = page && TITLES[page] ? `${TITLES[page]} · Oddity` : "Oddity — read the odds before you take them";
  try {
    if (!page) return await viewHome();
    if (page === "method") return viewMethod();
    if (page === "board") return await viewBoard();
    if (page === "today") return await viewToday();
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
    if (page === "rewards") return await viewRewards();
    if (page === "settling") return await viewSettling();
    if (page === "traders") return await viewTraders();
    if (page === "wallet" && arg) return await viewWallet(arg);
    if (page === "wallet") return await viewTraders(); // the wallet lookup lives on the traders page
    if (page === "record") return await viewRecord();
    if (page === "agents") return await viewAgents();
    return await viewBoard();
  } catch (e) {
    view.innerHTML = errorBox(e);
  } finally {
    const note = { yield: SRC.scan, negrisk: SRC.scan, traps: SRC.scan, ladders: SRC.scan, baskets: SRC.scan, fineprint: SRC.scan, flow: SRC.data + " Large trades refresh every 45 seconds.", today: "Source: Oddity's hourly seals scored against Polymarket results, and the live scan every 3 minutes.", record: "Source: Oddity's own hourly Merkle seals, scored against Polymarket results.", agents: SRC.chain, watch: "Your watchlist and alerts stay in this browser. " + SRC.scan }[page];
    if (note && !view.querySelector(".srcnote")) view.insertAdjacentHTML("beforeend", srcNote(note));
  }
}
window.addEventListener("hashchange", route);
updateWatchCount();
startAlerts();
refreshSummary().then((s) => (renderLive(), route()));
