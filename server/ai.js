// AI read: one Claude call that researches the question on the web, argues both
// sides, reads the fine print, and returns a probability as JSON.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.Vernier_MODEL || "claude-opus-5-5";
let client = null;

export function aiEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
function getClient() {
  if (!client) client = new Anthropic({ timeout: 180_000, maxRetries: 1 });
  return client;
}

const SYSTEM = `You are a careful forecaster pricing a Polymarket contract.
Work in three passes and keep each short:
1. Base rate: how often do events like this happen in the time left? Search the web for the latest facts first.
2. Fine print: read the resolution rules exactly. Note any wording that makes YES harder or easier than the headline suggests.
3. Verdict: give your own probability that this market resolves YES. Do not anchor on the market price; it is shown only so you can explain disagreement.

Finish with one fenced \`\`\`json block and nothing after it, matching:
{"probability": number 0-1, "confidence": "low"|"medium"|"high",
 "summary": "2 plain sentences a non-trader understands",
 "for_yes": ["short reason", ...], "for_no": ["short reason", ...],
 "rule_notes": ["fine-print point", ...],
 "facts": [{"claim": "dated fact you relied on", "source": "url"}]}`;

function marketBrief(m) {
  return [
    `Question: ${m.question}`,
    m.label ? `Outcome: ${m.label}` : "",
    `Event: ${m.eventTitle}`,
    `Closes: ${m.end} (${m.daysLeft?.toFixed(1)} days from now). Today is ${new Date().toISOString().slice(0, 10)}.`,
    `Market price now: YES ${(m.yes * 100).toFixed(1)}% (bid ${m.bid ?? "-"}, ask ${m.ask ?? "-"})`,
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
  const p = Number(obj.probability);
  if (!(p >= 0 && p <= 1)) throw new Error("Model returned no valid probability");
  return {
    probability: Math.min(0.99, Math.max(0.01, p)),
    confidence: ["low", "medium", "high"].includes(obj.confidence) ? obj.confidence : "medium",
    summary: String(obj.summary || ""),
    forYes: (obj.for_yes || []).map(String).slice(0, 6),
    forNo: (obj.for_no || []).map(String).slice(0, 6),
    ruleNotes: (obj.rule_notes || []).map(String).slice(0, 6),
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
    model: final.model || MODEL,
    at: Date.now(),
  };
}
