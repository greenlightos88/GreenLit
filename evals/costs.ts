/**
 * What GreenLit costs to run, and how many writers fit in free plans.
 *
 *   bun evals/costs.ts
 *
 * MEASURED values come from this code on a local Convex server with a script of
 * 165,000 characters: traffic from evals/traffic.ts, tokens from
 * evals/read-scenes.ts (short scenes, so tokens written are rounded up). ASSUMED
 * values are guesses about people, so change them when real use is known. Prices
 * are from each service's own pages on 2026-12-25.
 */
import { PROVIDERS } from "../convex/domain/inference/catalog";

const MEASURED = {
  // An hour of writing: saves, readings, one opening of the script, and two looks at the story.
  hour: { mb: 1.7, calls: 290 },
  // The same with story notes open beside the page.
  hourWithNotes: { mb: 3.7, calls: 315 },
  // The same two before the changes of 2026-12-25.
  before: { mb: 8.5, mbWithNotes: 20.8 },
  // One request to a model, with the reading dialog open.
  request: { mb: 0.46, calls: 6.5 },
  // Rows of one script, and what an hour of writing adds to its history.
  scriptMB: 0.3, historyMBPerHour: 0.035,
  // One request: 24,000 characters of scenes, the instructions, and story memory.
  scenesPerRequest: 17, charsPerRequest: 36_000,
  charsPerToken: 3.56, tokensWrittenPerScene: 220,
};
const ASSUMED = {
  // Share of writing time with story notes open.
  notesOpen: 0.25,
  // Convex counts each index as another copy of the table. These tables have one.
  copies: 2,
  // Repeated and wasted requests.
  extra: 1.1,
  // Newer Anthropic and OpenAI models count about this many times more tokens for the same text.
  newerTokenizer: 1.3,
  // Thinking before an answer, as a multiple of what is written.
  thinking: 1.5,
  // Sharing with viewers is not built. This is what it might add.
  viewersPerWriter: 5, viewsEach: 4, viewKB: 110, viewCalls: 10,
};
interface Person { hours: number; scenes: number; closer: number }
const PEOPLE = {
  light: { share: 0.6, hours: 2, scenes: 40, closer: 0 },
  typical: { share: 0.3, hours: 20, scenes: 250, closer: 0 },
  heavy: { share: 0.1, hours: 60, scenes: 900, closer: 120 },
};
const mean = (field: keyof Person): number => Object.values(PEOPLE).reduce((n, p) => n + p.share * p[field], 0);
const average: Person = { hours: mean("hours"), scenes: mean("scenes"), closer: mean("closer") };

const mixed = (closed: number, open: number): number => closed * (1 - ASSUMED.notesOpen) + open * ASSUMED.notesOpen;
const mbPerHour = mixed(MEASURED.hour.mb, MEASURED.hourWithNotes.mb);
const callsPerHour = Math.round(mixed(MEASURED.hour.calls, MEASURED.hourWithNotes.calls));
const mbBefore = mixed(MEASURED.before.mb, MEASURED.before.mbWithNotes);
const requests = (p: Person): number => ((p.scenes + p.closer) / MEASURED.scenesPerRequest) * ASSUMED.extra;
const viewers = { gb: (ASSUMED.viewersPerWriter * ASSUMED.viewsEach * ASSUMED.viewKB) / 1e6, calls: ASSUMED.viewersPerWriter * ASSUMED.viewsEach * ASSUMED.viewCalls };
const use = (p: Person, watched: boolean) => ({
  gb: (p.hours * mbPerHour + requests(p) * MEASURED.request.mb) / 1_000 + (watched ? viewers.gb : 0),
  calls: p.hours * callsPerHour + requests(p) * MEASURED.request.calls + (watched ? viewers.calls : 0),
  // A request holds half a gigabyte of memory for about 40 seconds.
  compute: (requests(p) * 0.5 * 40) / 3_600,
});
/** Megabytes stored after some months, for a writer with one feature-length script. */
const stored = (p: Person, months: number): number => (MEASURED.scriptMB + MEASURED.historyMBPerHour * p.hours * months) * ASSUMED.copies;
const FREE_STORAGE_MB = 500;

type Service = keyof typeof PROVIDERS;
/** US dollars to read some scenes. */
function reading(scenes: number, service: Service, model: string): number {
  const price = PROVIDERS[service].models.find((m) => m.id === model)!;
  const newer = service === "anthropic" || service === "openai" ? ASSUMED.newerTokenizer : 1;
  const input = (MEASURED.charsPerRequest / MEASURED.scenesPerRequest / MEASURED.charsPerToken) * newer;
  const output = MEASURED.tokensWrittenPerScene * newer * ASSUMED.thinking;
  return (scenes * ASSUMED.extra * (input * price.input + output * price.output)) / 1e6;
}

const usd = (n: number): string => (n === 0 ? "$0" : n < 0.01 ? "under $0.01" : n < 100 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString()}`);
function table(title: string, head: string[], rows: (string | number)[][]): void {
  const line = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;
  console.log(`### ${title}\n\n${[line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n")}\n`);
}

console.log(`One hour of writing: ${mbPerHour.toFixed(1)} MB of database traffic, ${callsPerHour.toLocaleString()} calls.\n`);
table(
  "What fits in Convex's free plan (1 GB of database traffic and 1,000,000 calls a month, for the whole team)",
  ["Everyone is", "Traffic each", "Calls each", "Writers that fit", "Fitted before", "Months until 0.5 GB of storage is full"],
  Object.entries({ ...PEOPLE, "a mix (60% light, 30% typical, 10% heavy)": average, "the mix, with AI off": { ...average, scenes: 0, closer: 0 } }).map(([name, p]) => {
    const { gb, calls } = use(p, false);
    const fit = Math.floor(Math.min(1 / gb, 1e6 / calls));
    return [name, `${(gb * 1_000).toFixed(0)} MB`, Math.round(calls).toLocaleString(), fit, Math.floor(1_000 / (p.hours * mbBefore + requests(p) * 1.2)), Math.floor((FREE_STORAGE_MB / fit - stored(p, 0)) / (stored(p, 1) - stored(p, 0)))];
  }),
);

const MODELS: [Service, string][] = [
  ["anthropic", "claude-haiku-5-5"], ["openai", "gpt-6-luna"], ["groq", "openai/gpt-oss-120b"], ["openai", "gpt-6.1-terra"], ["anthropic", "claude-sonnet-5-6"], ["anthropic", "claude-opus-5-6"],
];
table(
  "What a writer would pay their own service each month",
  ["Model", "One full script (120 scenes)", ...Object.keys(PEOPLE)],
  MODELS.map(([service, model]) => [
    PROVIDERS[service].models.find((m) => m.id === model)!.name, usd(reading(120, service, model)), ...Object.values(PEOPLE).map((p) => usd(reading(p.scenes + p.closer, service, model))),
  ]),
);

/** Convex on whichever of its two paid plans is cheaper, and Clerk past 50,000 people. */
function hosting(writers: number, p: Person): number {
  const each = use(p, true);
  const [gb, calls, hours] = [each.gb * writers, each.calls * writers, each.compute * writers];
  const over = (amount: number, free: number, price: number) => Math.max(0, amount - free) * price;
  const starter = over(gb, 1, 0.22) + over(calls / 1e6, 1, 2.2) + over(hours, 20, 0.33);
  const professional = 25 + over(gb, 50, 0.2) + over(calls / 1e6, 25, 2) + over(hours, 250, 0.3);
  // A year of history, past what each plan includes.
  const gbStored = (stored(p, 12) * writers) / 1_000;
  return Math.min(starter + over(gbStored, 0.5, 0.22), professional + over(gbStored, 50, 0.2)) + over(writers, 50_000, 0.02);
}
table(
  "What GreenLit would pay each month, by number of writers",
  ["Writers", "All light", "All typical", "All heavy", "A mix", "The mix, if GreenLit also paid for AI (Haiku 5.5, closer readings on Sonnet 5.6)"],
  [100, 1_000, 10_000, 1_000_000].map((writers) => {
    const ai = writers * (reading(average.scenes, "anthropic", "claude-haiku-5-5") + reading(average.closer, "anthropic", "claude-sonnet-5-6"));
    return [writers.toLocaleString(), ...[...Object.values(PEOPLE), average].map((p) => usd(hosting(writers, p))), usd(hosting(writers, average) + ai)];
  }),
);

const DAY_MICROS = 110_000 * 0.8;
table(
  "The free daily amount on Cloudflare (10,000 neurons, of which 80% is used), if a server offered it",
  ["Model", "Scenes a day", "Full scripts a day", "Typical writers it could carry"],
  PROVIDERS.cloudflare.models.map((m) => {
    const scenes = Math.floor(DAY_MICROS / (reading(1, "cloudflare", m.id) * 1e6));
    return [m.name, scenes.toLocaleString(), (scenes / 120).toFixed(1), Math.floor((scenes * 30) / PEOPLE.typical.scenes)];
  }),
);

const tokensPerScene = (MEASURED.charsPerRequest / MEASURED.scenesPerRequest / MEASURED.charsPerToken + MEASURED.tokensWrittenPerScene * ASSUMED.thinking) * ASSUMED.extra;
const HOURS = 730;
// Published vLLM figures for GPT-OSS 120B: about 6,095 tokens a second in and out together.
const SPEED = 6_095;
const cards: [string, number][] = [["H100 PCIe at $2.89 an hour", 2.89], ["H100 SXM at $4.39 an hour", 4.39]];
table(
  "Renting a graphics card instead",
  ["Always on", "Each month", "Scenes a month, busy a quarter of the time", "The same scenes on GPT-OSS 120B at Groq", "On Haiku 5.5"],
  cards.map(([name, hourly]) => {
    const scenes = (SPEED * 3_600 * HOURS * 0.25) / tokensPerScene;
    return [name, usd(hourly * HOURS), `${(scenes / 1e6).toFixed(1)} million`, usd(reading(scenes, "groq", "openai/gpt-oss-120b")), usd(reading(scenes, "anthropic", "claude-haiku-5-5"))];
  }),
);
