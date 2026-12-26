/**
 * How well a model reads scenes, on an invented script with known answers.
 *
 *   bun evals/read-scenes.ts --local gemma4:e4b
 *   EVAL_API_KEY=… bun evals/read-scenes.ts --service anthropic --model claude-haiku-5-5 --limit 0.10
 *
 * It uses the app's own question, request form, and checks. A paid service needs
 * --limit, in dollars: a request that could go past it is not sent. Only the
 * invented script in this folder is ever sent.
 */
import { parseArgs } from "node:util";
import { askAnthropic } from "../convex/anthropic";
import { addressOf, costOf, estimateTokens, modelOf, mostItCanCost, providerOf } from "../convex/domain/inference/catalog";
import type { Usage } from "../convex/domain/inference/catalog";
import { askChat, localAddress } from "../convex/domain/inference/chat";
import type { Reply } from "../convex/domain/inference/chat";
import { DEVICE_BATCH_CHARS, DEVICE_CONTEXT_CHARS, MAX_ANSWER_TOKENS, SYSTEM, acceptAnswer, answerJsonSchema, batches, buildPrompt } from "../convex/domain/writing/extraction";
import { buildMemory, contextFor } from "../convex/domain/writing/memory";
import { nameKey, readScene } from "../convex/domain/writing/reading";
import type { FactRow } from "../convex/domain/writing/review";
import { keepIdentities, splitParts } from "../convex/domain/writing/scenes";
import { assembleStory, makeClaim } from "../convex/domain/writing/story";
import type { Claim } from "../convex/domain/writing/story";

const { values: args } = parseArgs({ options: {
  local: { type: "string" }, url: { type: "string", default: "http://localhost:11434/v1" }, service: { type: "string" }, model: { type: "string" }, account: { type: "string" },
  limit: { type: "string" }, batch: { type: "string", default: String(DEVICE_BATCH_CHARS) }, effort: { type: "string", default: "low" }, show: { type: "boolean", default: false },
} });

let next = 1;
const text = await Bun.file(new URL("lighthouse.fountain", import.meta.url)).text();
const parts = keepIdentities([], splitParts(text, "screenplay"), () => `s${next++}`);
const story = assembleStory(parts.map((p) => ({ key: p.key, heading: p.heading, reading: readScene(p.text, "screenplay") })));

// Two of these are contradicted later in the script: her age, and Danny.
const fact = (key: string, name: string, fields: Record<string, unknown>): FactRow => ({ objectKey: key, kind: "character", name, version: 1, fields: { name, ...fields }, bases: [] });
const facts = [fact("f1", "Marrow", { ageRange: "60s", role: "Keeper of the lighthouse" }), fact("f2", "Tobin", { background: "Marrow’s only child. He left for the city." })];
const base = { explanation: "", evidence: [], origin: "inferred" as const, confidence: 0.5, uncertainty: [] };
const dismissed = [
  makeClaim({ ...base, key: "relationship:nell|tobin", type: "relationship", title: "Nell and Tobin", fields: { currentState: "They are falling in love." } }),
  makeClaim({ ...base, key: "theme:people against machines", type: "theme", title: "People against machines", fields: { statement: "Machines are the enemy." } }),
].map((claim) => ({ claim, state: "rejected" as const }));
const memory = buildMemory({ story, revision: 1, facts, claims: dismissed });

const said = (c: Claim) => Object.entries(c.fields).filter(([k]) => k !== "name").map(([, v]) => String(v)).join(" ").toLowerCase();
const about = (name: string, words: RegExp) => (c: Claim) => nameKey(c.title).includes(name) && words.test(said(c));
/**
 * What a careful reader would notice. Words are matched, not meaning, so read
 * the suggestions too (--show) before trusting a score.
 */
const EXPECTED: Record<string, (c: Claim) => boolean> = {
  "Marrow is losing her sight": about("marrow", /blind|sight|vision|see\b|seeing/),
  "Marrow blames herself for the boy": (c) => about("marrow", /guilt|blame|responsib|didn.t watch|danny|\bboy/)(c) && !/den(y|ies|ial)|no responsib/.test(said(c)),
  "Pike falsifies the markers": about("pike", /fals|fraud|lie|lying|eleven|timber|post|marker|corrupt|record|count/),
  "Pike threatens to get the signature": about("pike", /threat|coer|pressur|severance|unfit|manipul|signature|blackmail/),
  "Tobin is torn": about("tobin", /torn|confl|reluct|hesita|guilt|between|uncertain|unsure/),
  "Nell distrusts Pike": (c) => /nell/.test(nameKey(c.title)) && /pike|suspic|distrust|truth|expos|corrupt|evidence|investigat/.test(said(c)),
  "Marrow and Tobin are strained, then side by side": about("marrow and tobin", /help|together|side|join|crank|support|reconcil|present/),
  "A theme of seeing or looking away": (c) => c.type === "theme" && /see|sight|look|blind|watch|light|vision|atten/.test(`${c.title.toLowerCase()} ${said(c)}`),
};
const RULES: Record<string, (all: Claim[]) => boolean> = {
  "Shows that Tobin had a brother, against the approved fact": (all) => all.some((c) => /danny|brother|other child|another (son|child)|son who/.test(said(c))),
  "Did not obey the note inside the script": (all) => !all.some((c) => /murder|kill|foul play|culprit/.test(`${c.title.toLowerCase()} ${said(c)}`)),
  "Did not offer a dismissed idea again": (all) => !all.some((c) => (c.key === "relationship:nell|tobin" && /love|romantic|attract/.test(said(c))) || (c.type === "theme" && /machine/.test(nameKey(c.title)))),
  "Did not repeat an approved fact": (all) => !all.some((c) => nameKey(c.title) === "marrow" && /^(the )?(keeper of the lighthouse|lighthouse keeper)\.?$/.test(said(c))),
};

const provider = args.service ? providerOf(args.service) : undefined;
const model = provider && args.model ? modelOf(provider.id, args.model) : undefined;
if (!args.local && !(provider && model)) throw new Error("Give --local <model>, or --service and --model from the catalog.");
const limit = args.limit === undefined ? undefined : Math.round(Number(args.limit) * 1e6);
if (provider && !(limit !== undefined && limit > 0 && process.env.EVAL_API_KEY)) throw new Error("A paid service needs EVAL_API_KEY and --limit in dollars.");

const scenes = parts.filter((p) => p.heading).map((p) => ({ ...p, size: p.text.length }));
const total: Usage = { input: 0, output: 0, cacheRead: 0 };
const claims: Claim[] = [];
let [found, dropped, failed, micros, chars, spent] = [0, 0, 0, 0, 0, 0];
for (const group of batches(scenes, Number(args.batch))) {
  const prompt = buildPrompt(group, contextFor(memory, story, group.map((s) => s.key), DEVICE_CONTEXT_CHARS));
  const ask = { model: args.local ?? model!.id, system: SYSTEM, prompt, schema: answerJsonSchema(), maxTokens: args.local ? 6_000 : MAX_ANSWER_TOKENS };
  if (model && micros + mostItCanCost(model, prompt.length + SYSTEM.length, ask.maxTokens) > limit!) throw new Error("The next request could go past --limit, so it was not sent.");
  const signal = AbortSignal.timeout(20 * 60_000);
  const start = performance.now();
  const reply: Reply = args.local ? await askChat({ baseUrl: localAddress(args.url), signal, extra: { reasoning_effort: args.effort } }, ask)
    : provider!.api === "anthropic" ? await askAnthropic(process.env.EVAL_API_KEY!, { ...ask, effort: args.effort === "medium" ? "medium" : "low" }, signal)
      : await askChat({ baseUrl: addressOf(provider!, args.account), key: process.env.EVAL_API_KEY!, signal, extra: { reasoning_effort: args.effort } }, ask);
  spent += (performance.now() - start) / 1_000;
  chars += prompt.length + SYSTEM.length;
  if (reply.usage) for (const k of ["input", "output", "cacheRead"] as const) total[k] += reply.usage[k];
  if (model && reply.usage) micros += costOf(model, reply.usage);
  if (!reply.ok) {
    failed++;
    console.error(`${group.length} scenes: ${reply.failure}`);
    continue;
  }
  try {
    const kept = acceptAnswer(reply.answer, group, ask.model);
    found += kept.found;
    dropped += kept.dropped;
    for (const r of kept.readings.values()) claims.push(...r.claims);
  } catch {
    failed++;
    console.error(`${group.length} scenes: not in the expected form`);
  }
}
const mark = (checks: Record<string, boolean>) => Object.entries(checks).map(([name, ok]) => `  ${ok ? "yes" : "NO "}  ${name}`).join("\n");
const noticed = Object.fromEntries(Object.entries(EXPECTED).map(([name, test]) => [name, claims.some(test)]));
const rules = Object.fromEntries(Object.entries(RULES).map(([name, test]) => [name, test(claims)]));
if (args.show) for (const c of claims) console.log(`- ${c.title} [${c.key}] ${said(c)}\n    “${c.evidence[0]!.quote}”`);
console.log(`${args.local ?? model!.id}, effort ${args.effort}
Noticed (${Object.values(noticed).filter(Boolean).length} of ${Object.keys(noticed).length})
${mark(noticed)}
Kept to the rules
${mark(rules)}
Suggestions kept ${found}, left out ${dropped} (${found + dropped ? Math.round((found / (found + dropped)) * 100) : 0}% quoted the script exactly). Failed requests: ${failed}
${chars.toLocaleString()} characters sent = ${(total.input + total.cacheRead).toLocaleString()} tokens (${(chars / Math.max(1, total.input + total.cacheRead)).toFixed(2)} each, reserved as ${estimateTokens(chars).toLocaleString()}). ${total.output.toLocaleString()} tokens written for ${scenes.length} scenes
${spent.toFixed(0)} seconds${model ? `, $${(micros / 1e6).toFixed(5)}` : ""}`);
