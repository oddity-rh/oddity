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
const ago = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`auspex:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`auspex:${k}`, JSON.stringify(v));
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
    <div class="card-top"><span class="tag">${esc(r.inputs?.asset || r.domain?.label || "")}${r.model === "ai-read" ? " · AI read" : ""}</span>${tag}</div>
    <p class="q">${esc(r.question)}</p>
    <div class="pair"><div><small>Market says</small><b>${pct(r.yes)}</b></div><div class="ours"><small>AUSPEX says</small><b>${pct(r.fair)}</b></div></div>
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
  const onlyGaps = store.get("onlyGaps", true);
  view.innerHTML = `
    <section class="head">
      <p class="crumb">Price gaps</p>
      <h1>${s?.scannedAt ? title(`${s.gaps} Polymarket prices`, "are off by more than the cost to trade.") : title("Reading every", "live Polymarket price…")}</h1>
      <p class="lede">For each crypto price market we compute the odds from the live coin price, how much it has been moving, and the time left. When our odds beat the price you can actually buy at, it shows up here.</p>
      ${searchForm()}
      <div class="stats">
        <div class="stat"><b>${s?.markets?.toLocaleString() ?? "–"}</b><span>live markets watched (sports excluded)</span></div>
        <div class="stat"><b>${s?.modeled ?? "–"}</b><span>priced by our model right now</span></div>
        <a class="stat" href="#/ladders"><b>${s?.ladderBreaks ?? "–"}</b><span>ladder breaks: locked profit at today's prices</span></a>
        <a class="stat" href="#/record"><b>${s?.ledger?.forecasts ?? "–"}</b><span>forecasts on the public record</span></a>
      </div>
    </section>
    <div class="explain">
      <div><b>○&nbsp; Market says</b>The YES price on Polymarket, read as a probability. 34¢ means the crowd gives it 34%.</div>
      <div><b>◆&nbsp; AUSPEX says</b>Our probability from the live price model. The bar between them is the gap: green when YES is cheap, red when NO is.</div>
      <div><b>Worth per share</b>Our probability minus the price you would pay right now, after crossing the buy/sell gap. We list it only when it is ${cents(s?.minEdge ?? 0.02, 0)} or more.</div>
    </div>
    <div class="toolbar" id="toolbar">
      ${["ALL", "BTC", "ETH", "SOL", "XRP", "DOGE"].map((a) => `<button class="chip ${a === asset ? "on" : ""}" data-asset="${a}">${a === "ALL" ? "All coins" : a}</button>`).join("")}
      <span class="spacer"></span>
      <label class="toggle"><input type="checkbox" id="onlyGaps" ${onlyGaps ? "checked" : ""}/> Only show markets worth trading</label>
    </div>
    <div id="cards" class="grid"><div class="loading">Loading markets…</div></div>`;

  bindSearch();
  $("#toolbar").addEventListener("click", (e) => {
    const b = e.target.closest("[data-asset]");
    if (!b) return;
    store.set("asset", b.dataset.asset);
    viewBoard();
  });
  $("#onlyGaps").addEventListener("change", (e) => {
    store.set("onlyGaps", e.target.checked);
    viewBoard();
  });

  try {
    let rows = await api(`/api/board?domain=all&limit=200${onlyGaps ? "&gaps=1" : ""}`);
    if (asset !== "ALL") rows = rows.filter((r) => r.inputs?.asset === asset);
    $("#cards").innerHTML = rows.length
      ? rows.slice(0, 60).map(marketCard).join("")
      : `<div class="empty" style="grid-column:1/-1">No ${asset === "ALL" ? "" : asset + " "}market is off by more than the trading cost right now. Untick the filter to see every priced market.</div>`;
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
      : `<p class="sub">We price crypto price markets with a model. For this market, run an AI read: it searches the news, checks the base rate and reads the rules before giving a probability.</p>`;

  view.innerHTML = `
    <section class="head">
      <p class="crumb"><a href="#/board">← Price gaps</a><span>·</span><span>${esc(m.domain?.label || "")}</span></p>
      <h1 class="q-title">${esc(m.question)}</h1>
      <p class="sub">${esc(m.eventTitle)} · closes in ${timeLeft(m.daysLeft)} · <a href="${esc(m.url)}" target="_blank" rel="noopener" class="link">Open on Polymarket ↗</a></p>
    </section>
    <div class="detail">
      <div>
        <div class="panel">
          <div class="big"><div><small>Market says</small><b>${pct(m.yes)}</b></div><div class="ours"><small>AUSPEX says</small><b>${pct(m.fair ?? m.ai?.probability)}</b></div></div>
          ${scale(m.yes, m.fair ?? m.ai?.probability ?? null, m.side)}
          ${actionLine(m, s?.minEdge)}
          <div class="meta"><span>Best buy (ask) <b>${cents(m.ask)}</b></span><span>Best sell (bid) <b>${cents(m.bid)}</b></span><span>24h move <b>${m.change1d >= 0 ? "+" : ""}${cents(m.change1d)}</b></span><span>24h volume <b>${usd(m.volume24h)}</b></span><span>Order book depth <b>${usd(m.liquidity)}</b></span></div>
        </div>
        <div class="panel"><h3>Why we get this number</h3>${m.reason ? `<p class="reason">${esc(m.reason)}</p>` : ""}${why}</div>
        <div class="panel" id="aiPanel"></div>
        <div class="panel"><h3>Fine print</h3><p class="sub">Rule wording that can change who gets paid. Quotes come straight from the market rules.</p>
          ${m.fine.flags.length ? `<div class="flags">${m.fine.flags.map((f) => `<div class="flag ${f.level}"><b>${esc(f.title)}</b><p>${esc(f.plain)}</p><q>${esc(f.quote)}</q></div>`).join("")}</div>` : `<p class="sub">Nothing unusual in the rules.</p>`}
          <details style="margin-top:14px"><summary class="sub">Read the full rules</summary><pre class="rules">${esc(m.description)}</pre>${m.resolutionSource ? `<p class="src">Resolution source: ${esc(m.resolutionSource)}</p>` : ""}</details>
        </div>
      </div>
      <div>
        <div class="panel"><h3>How much to put in</h3><p class="sub">Quarter-Kelly: a conservative size that grows a bankroll when our odds are right, and caps any single bet at 10%.</p>
          <label class="field">Your bankroll (USD)<input id="bankroll" type="number" min="1" step="50" value="${bankroll}" inputmode="decimal"/></label>
          <div class="sizes" id="sizes"></div>
        </div>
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
  renderAi(m, s);
}

function renderAi(m, s) {
  const el = $("#aiPanel");
  const r = m.ai;
  if (r) {
    el.innerHTML = `<h3>AI read <span class="tag ink">${pct(r.probability)} YES · ${esc(r.confidence)} confidence</span></h3>
      <div class="ai-out"><p class="reason">${esc(r.summary)}</p>
        ${r.forYes.length ? `<b>For YES</b><ul>${r.forYes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.forNo.length ? `<b>For NO</b><ul>${r.forNo.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.ruleNotes.length ? `<b>Rules to watch</b><ul>${r.ruleNotes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${r.facts.length ? `<b>Facts used</b><ul>${r.facts.map((f) => `<li>${esc(f.claim)} ${f.source ? `<a class="src" href="${esc(f.source)}" target="_blank" rel="noopener">source ↗</a>` : ""}</li>`).join("")}</ul>` : ""}
        <p class="sub">Read ${ago(r.at)} by ${esc(r.model)}. ${r.priceCheck.checked ? `${r.priceCheck.checked - r.priceCheck.mismatched} of ${r.priceCheck.checked} market prices it quoted match the live data.` : ""}</p>
      </div>`;
    return;
  }
  if (!s?.ai) {
    el.innerHTML = `<h3>AI read</h3><p class="sub">A researched forecast for any market: news search, base rate and rule check, ending in one probability. Opens to holders first; details on the <a href="#/agents">$AUSPEX page</a>.</p>`;
    return;
  }
  el.innerHTML = `<h3>AI read</h3><p class="sub">Claude searches the news, checks how often things like this happen, reads the rules, then gives its own probability. Takes about a minute.</p>
    <button class="btn dark" id="aiBtn">Run AI read</button> <span class="sub" id="aiMsg"></span>`;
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

/* ---------- ladders ---------- */

function ladderTrade(b) {
  return `<div class="trade">
    <div class="leg-box">Buy <b>YES ${cents(b.easier.ask)}</b>${esc(b.easier.label)}</div><span class="op">+</span>
    <div class="leg-box">Buy <b>NO ${cents(1 - b.harder.bid)}</b>${esc(b.harder.label)}</div><span class="op">=</span>
    <div class="leg-box">Cost <b>${cents(b.cost)}</b>pays at least $1</div>
  </div>`;
}

async function viewLadders() {
  setNav("ladders");
  loading();
  const rows = await api("/api/ladders").catch((e) => ({ error: e }));
  view.innerHTML = `
    <section class="head"><p class="crumb">Ladder breaks</p>
      <h1>${title("When the harder outcome costs more,", "the pair is a locked profit.")}</h1>
      <p class="lede">“Bitcoin reaches $100K” can only happen if “Bitcoin reaches $95K” happens too. So the harder one should never be priced higher. When it is, buying YES on the easier rung and NO on the harder rung costs less than $1 and pays at least $1 whatever happens.</p>
    </section>
    ${rows.error ? errorBox(rows.error) : rows.length ? `<div class="list">${rows.map((b) => `<div class="card">
        <div class="card-top"><a href="${esc(b.url)}" target="_blank" rel="noopener" class="q" style="margin:0;text-decoration:none">${esc(b.eventTitle)} ↗</a><span class="tag yes">+${cents(b.lockedProfit)} per pair</span></div>
        ${ladderTrade(b)}
        <div class="meta"><span>Return on cost <b>${pct(b.lockedProfit / b.cost)}</b></span><span>Smaller side's book depth <b>${usd(b.size)}</b></span><span>Easier rung YES <b>${pct(b.easier.yes)}</b></span><span>Harder rung YES <b>${pct(b.harder.yes)}</b></span></div>
      </div>`).join("")}</div>` : `<div class="empty">Every ladder is in order right now. Breaks usually appear right after big price moves; this page refreshes every 3 minutes.</div>`}`;
}

/* ---------- baskets ---------- */

async function viewBaskets() {
  setNav("baskets");
  loading();
  const rows = await api("/api/books").catch((e) => ({ error: e }));
  const label = { buy_all: ["Buy every outcome under $1", "yes"], sell_all: ["Outcome bids add to more than $1", "yes"], overpriced: ["Outcomes add to more than 100%", "amber"], underpriced: ["Outcomes add to less than 100%", ""], fair: ["Adds up to 100%", ""] };
  view.innerHTML = `
    <section class="head"><p class="crumb">Baskets</p>
      <h1>${title("Only one outcome can win,", "so the prices should add up to $1.")}</h1>
      <p class="lede">In a “who wins” style event, exactly one outcome pays $1. If buying every outcome costs less than $1, the basket is a profit. If the outcomes add up to well over 100%, the field as a whole is overpriced and NO on the long shots is usually the better side.</p>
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
      <p class="lede">Busy markets whose wording or oracle status can surprise traders: announcements that may or may not count, first-release numbers, disputed results and late clarifications. Red means read the rules before trading.</p>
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
      <div class="stat"><b>${f(rec.modelBrier)}</b><span>AUSPEX Brier score (lower is better)</span></div>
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
    ${rec.recent.length ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th class="r">Result</th><th class="r">AUSPEX</th><th class="r">Market</th><th class="r">Closer</th></tr></thead><tbody>${rec.recent.map((r) => `<tr><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.question)}</a></td><td class="r">${r.outcome ? "YES" : "NO"}</td><td class="r mono">${pct(r.fair)}</td><td class="r mono">${pct(r.crowd)}</td><td class="r ${r.modelErr < r.crowdErr ? "ok" : r.modelErr > r.crowdErr ? "bad" : ""}">${r.modelErr < r.crowdErr ? "AUSPEX" : r.modelErr > r.crowdErr ? "Market" : "Tie"}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No settled markets yet. ${rec.pending} forecasts are waiting for their result.</div>`}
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
    <section class="head"><p class="crumb">Agents &amp; $AUSPEX</p>
      <h1>${title("Plug the same reads", "into your own agent.")}</h1>
      <p class="lede">Everything on this site is available as an MCP server and a plain JSON API. No signup and no wallet connection.</p>
    </section>
    <div class="detail">
      <div>
        <div class="panel"><h3>MCP server</h3><p class="sub">Add this to Claude Code, Claude Desktop, Cursor or any MCP client.</p>
<pre class="code">{
  "mcpServers": {
    "auspex": { "url": "${origin}/mcp" }
  }
}</pre>
          <p class="sub">Claude Code, one line:</p><pre class="code">claude mcp add --transport http auspex ${origin}/mcp</pre>
          <dl class="kv" style="margin-top:12px">
            <dt><code>read_market</code></dt><dd>one market, fully priced</dd>
            <dt><code>list_price_gaps</code></dt><dd>model vs book, after costs</dd>
            <dt><code>list_ladder_breaks</code></dt><dd>locked-profit pairs</dd>
            <dt><code>list_book_sums</code></dt><dd>baskets off $1</dd>
            <dt><code>list_fine_print</code></dt><dd>rule and oracle flags</dd>
            <dt><code>ai_read</code></dt><dd>researched AI forecast</dd>
            <dt><code>track_record</code></dt><dd>Brier vs market</dd>
            <dt><code>get_seal</code></dt><dd>hourly root + proofs</dd>
          </dl>
        </div>
        <div class="panel"><h3>JSON API</h3><p class="sub">Same data, plain HTTP GET.</p>
<pre class="code">curl ${origin}/api/board?gaps=1
curl ${origin}/api/market?q=bitcoin+100k
curl ${origin}/api/ladders
curl ${origin}/api/books
curl ${origin}/api/fineprint
curl ${origin}/api/record
curl ${origin}/api/seals</pre></div>
      </div>
      <div>
        <div class="panel"><h3>$AUSPEX holder tiers</h3><p class="sub">Holding $AUSPEX raises your daily AI reads. We only read your balance; paste any address, nothing to sign.</p>
          <div class="tiers" id="tiers"></div>
          <form id="walletForm" style="margin-top:16px"><label class="field">Your Robinhood Chain address<input id="wallet" placeholder="0x…" value="${esc(wallet)}" autocomplete="off" spellcheck="false"/></label><button class="btn dark">Check my tier</button></form>
          <p id="tierOut" class="sub" style="margin-top:10px"></p>
        </div>
        <div class="panel"><h3>Token</h3><dl class="kv"><dt>Chain</dt><dd>Robinhood Chain (4663)</dd><dt>Contract</dt><dd>${s?.token ? `<span style="word-break:break-all">${esc(s.token.ca)}</span>` : "announced on X"}</dd><dt>AI reads</dt><dd>${s?.ai ? "live" : "opening soon"}</dd></dl></div>
      </div>
    </div>`;
  const tiersEl = $("#tiers");
  const showTier = (t) => {
    tiersEl.innerHTML = (t?.tiers || [{ id: "visitor", name: "Visitor", min: 0, aiPerDay: 3 }, { id: "reader", name: "Reader", min: 1e6, aiPerDay: 15 }, { id: "augur", name: "Augur", min: 5e6, aiPerDay: 60 }])
      .map((x) => `<div class="tier ${t?.id === x.id ? "on" : ""}"><small class="sub">${esc(x.name)}</small><b>${x.aiPerDay}/day</b><small class="sub">${x.min ? `hold ${(x.min / 1e6).toFixed(0)}M $AUSPEX` : "everyone"}</small></div>`)
      .join("");
  };
  const check = async (addr) => {
    try {
      const t = await api(`/api/tier?wallet=${encodeURIComponent(addr)}`);
      showTier(t);
      $("#tierOut").textContent = t.wallet ? `${t.name}: ${Number(t.balance).toLocaleString()} $AUSPEX · ${t.aiPerDay} AI reads per day.` : addr ? "That is not a valid 0x address." : "";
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
}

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
    ["#/fineprint", s.fineFlags, "rule alerts"],
    ["#/record", (s.ledger?.forecasts ?? 0).toLocaleString(), "forecasts sealed"],
    ["#/record", s.ledger?.epochs ?? 0, "hourly seals"],
    ["#/board", ago(s.scannedAt).replace(" ago", ""), "since last scan"],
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
    <section class="hero" aria-label="AUSPEX">
      <canvas id="field" aria-hidden="true"></canvas>
      <div class="hero-copy" id="heroCopy">
        <h1>${title("Read the odds", "before you take them.")}</h1>
        <p class="hero-sub">AUSPEX prices Polymarket crypto markets from the live coin price, then shows where the crowd is off after trading costs.</p>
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
          <h2 class="h2">${title("Five ways", "to read a market.")}</h2>
          <p>Each one answers a single question before you trade. Counts are live from the last scan.</p>
        </div>
        <div class="readings">
          ${[
            ["#/board", "Price gaps", "Is the price wrong? Our odds from live spot and volatility, compared with the price you can buy at.", s?.gaps, "worth trading"],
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
  closeSheet();
  try {
    if (!page) return await viewHome();
    if (page === "board") return await viewBoard();
    if (page === "m" && arg) return await viewMarket(arg, false);
    if (page === "find" && arg) return await viewMarket(arg, true);
    if (page === "ladders") return await viewLadders();
    if (page === "baskets") return await viewBaskets();
    if (page === "fineprint") return await viewFine();
    if (page === "record") return await viewRecord();
    if (page === "agents") return await viewAgents();
    return await viewBoard();
  } catch (e) {
    view.innerHTML = errorBox(e);
  }
}
window.addEventListener("hashchange", route);
refreshSummary().then(route);
