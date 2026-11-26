// AI read: one Claude call that researches the question on the web, argues both
// sides, reads the fine print, and returns a probability as JSON.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.ODDITY_MODEL || process.env.Vernier_MODEL || "claude-opus-5-5";
let client = null;

export function aiEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
function getClient() {
  if (!client) client = new Anthropic({ timeout: 180_000, maxRetries: 1 });
  return client;
}

const SYSTEM = `You are a panel of three forecasters pricing one Polymarket contract. Search the web for the latest facts first, then write each role in turn and keep each short.

1. Base-rate analyst: how often do events like this happen in the time left? Use the reference class, the sibling outcomes, and the order book. Quote 2-3 market figures exactly as given in the brief (price, spread, 24h volume, depth, 24h move, days left), e.g. "YES at 58.0% on $480,000 24h volume".
2. Trap devil: read the resolution rules exactly. Name any wording, clock cutoff, data source, or liquidity issue that makes YES harder or easier than the headline suggests, and rate that risk.
3. Chief forecaster: weigh the two and give your own probability that this resolves YES. Do not anchor on the market price; it is shown so you can explain disagreement. State one concrete event that would prove you wrong.

Write everything in plain English a non-trader understands. Finish with one fenced \`\`\`json block and nothing after it, matching:
{"base_rate": {"headline": "6-10 words", "analysis": "2-3 sentences", "quotes": ["exact figure from the brief", ...]},
 "trap_devil": {"headline": "6-10 words", "analysis": "2-3 sentences", "risk": "low"|"medium"|"high"},
 "chief": {"probability": number 0-1, "confidence": "low"|"medium"|"high", "thesis": "2 sentences", "invalidation": "1 sentence"},
 "summary": "2 plain sentences",
 "for_yes": ["short reason", ...], "for_no": ["short reason", ...],
 "rule_notes": ["fine-print point", ...],
 "facts": [{"claim": "dated fact you relied on", "source": "url"}]}`;

function marketBrief(m) {
  const sib = m.sibling?.top?.length ? `Sibling outcomes (YES price): ${m.sibling.top.map((x) => `${x.label} ${(x.yes * 100).toFixed(1)}%`).join("; ")}. Sum ${(m.sibling.sum * 100).toFixed(1)}%.` : "";
  const tr = (m.traps || []).length ? `Detected traps: ${m.traps.map((t) => t.title).join("; ")}` : "";
  const prior = m.fair != null ? `Oddity ${m.model === "actuarial" ? "order-book" : "price-path"} prior: YES ${(m.fair * 100).toFixed(1)}%` : "";
  return [
    `Question: ${m.question}`,
    m.label ? `Outcome: ${m.label}` : "",
    `Event: ${m.eventTitle}`,
    `Closes: ${m.end} (${m.daysLeft?.toFixed(1)} days from now). Today is ${new Date().toISOString().slice(0, 10)}.`,
    `Market price now: YES ${(m.yes * 100).toFixed(1)}% (bid ${m.bid ?? "-"}, ask ${m.ask ?? "-"})`,
    `Spread ${m.spread != null ? (m.spread * 100).toFixed(1) + "¢" : "-"}, 24h volume $${Math.round(m.volume24h || 0)}, book depth $${Math.round(m.liquidity || 0)}, 24h move ${((m.change1d || 0) * 100).toFixed(1)} pts`,
    prior,
    sib,
    tr,
    `Resolution source: ${m.resolutionSource || "see rules"}`,
    `Rules:\n${m.description.slice(0, 6000)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function parseJsonBlock(text) {
  const fenced = [...text.matchAll(/```json\s*([\s\S]*?)```/gi)].pop();
  const raw = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const obj = JSON.parse(raw);
  const chief = obj.chief || {};
  const p = Number(chief.probability ?? obj.probability);
  if (!(p >= 0 && p <= 1)) throw new Error("Model returned no valid probability");
  const lvl = (v, d) => (["low", "medium", "high"].includes(v) ? v : d);
  const strs = (a, n) => (Array.isArray(a) ? a.map(String).slice(0, n) : []);
  return {
    probability: Math.min(0.99, Math.max(0.01, p)),
    confidence: lvl(chief.confidence ?? obj.confidence, "medium"),
    summary: String(obj.summary || chief.thesis || ""),
    panel: {
      baseRate: { headline: String(obj.base_rate?.headline || "Base rate"), analysis: String(obj.base_rate?.analysis || ""), quotes: strs(obj.base_rate?.quotes, 4) },
      trapDevil: { headline: String(obj.trap_devil?.headline || "Fine print"), analysis: String(obj.trap_devil?.analysis || ""), risk: lvl(obj.trap_devil?.risk, "medium") },
      chief: { thesis: String(chief.thesis || ""), invalidation: String(chief.invalidation || "") },
    },
    forYes: strs(obj.for_yes, 6),
    forNo: strs(obj.for_no, 6),
    ruleNotes: strs(obj.rule_notes, 6),
    facts: (obj.facts || []).filter((f) => f && f.claim).map((f) => ({ claim: String(f.claim), source: String(f.source || "") })).slice(0, 8),
  };
}

// Numbers the model quotes about the market must match the real market data.
function checkQuotedPrices(read, m) {
  const text = [read.summary, ...read.forYes, ...read.forNo].join(" ");
  const mentions = [...text.matchAll(/(?:market|crowd|price|priced)[^.%]{0,40}?(\d{1,2}(?:\.\d)?)\s*%/gi)].map((x) => Number(x[1]));
  const actual = m.yes * 100;
  const bad = mentions.filter((v) => Math.abs(v - actual) > 3);
  return { checked: mentions.length, mismatched: bad.length };
}

// Every figure in the analyst's quotes is checked against the live market record.
export function verifyQuotes(quotes, m) {
  const allowed = [m.yes * 100, (1 - m.yes) * 100, m.fair != null ? m.fair * 100 : null, m.spread != null ? m.spread * 100 : null, m.volume24h, m.volume, m.liquidity, (m.change1d || 0) * 100, m.daysLeft, m.bid != null ? m.bid * 100 : null, m.ask != null ? m.ask * 100 : null, ...(m.sibling?.top || []).map((s) => s.yes * 100)].filter((n) => Number.isFinite(n));
  const checks = [];
  for (const raw of quotes || []) {
    const q = String(raw || "").trim();
    if (!q) continue;
    const nums = [...q.matchAll(/([+-]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(%|¢|bps|k|K)?/g)].map((x) => Number(x[1].replace(/,/g, "")) * (/k/i.test(x[2] || "") ? 1000 : 1));
    if (!nums.length) {
      const inRules = q.length >= 8 && String(m.description || "").toLowerCase().includes(q.toLowerCase().slice(0, 28));
      checks.push({ quote: q, verified: inRules, mode: inRules ? "rule_text" : "qualitative" });
      continue;
    }
    const ok = nums.some((n) => allowed.some((a) => Math.abs(n - a) <= Math.max(0.6, Math.abs(a) * 0.03)));
    checks.push({ quote: q, verified: ok, mode: ok ? "matches_market" : "unverified" });
  }
  const numeric = checks.filter((c) => c.mode !== "qualitative");
  const good = numeric.filter((c) => c.verified).length;
  return { checks, verified: good, total: numeric.length, integrity: numeric.length ? Math.round((good / numeric.length) * 100) : 100 };
}

export async function aiRead(market) {
  if (!aiEnabled()) throw new Error("AI reads are not configured on this server");
  const c = getClient();
  const messages = [{ role: "user", content: marketBrief(market) }];
  let final;
  for (let turn = 0; turn < 4; turn++) {
    const stream = c.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: SYSTEM,
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }],
      messages,
    });
    final = await stream.finalMessage();
    if (final.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: final.content });
  }
  if (final.stop_reason === "refusal") throw new Error("The model declined this market");
  const text = final.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  const read = parseJsonBlock(text);
  const sources = [];
  for (const b of final.content) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) if (r.url) sources.push({ title: r.title, url: r.url });
  }
  return {
    ...read,
    sources: sources.slice(0, 10),
    priceCheck: checkQuotedPrices(read, market),
    quoteCheck: verifyQuotes(read.panel.baseRate.quotes, market),
    model: final.model || MODEL,
    at: Date.now(),
  };
}
