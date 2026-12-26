/**
 * One request to a model, in the form that OpenAI, Groq, Cloudflare, Ollama,
 * vLLM, and llama.cpp all accept. Runs on the server and, for a model on the
 * writer's own computer, in the browser. Anthropic has its own library and is
 * called from readerAction.ts.
 */
import type { Usage } from "./catalog";

export interface Ask {
  model: string;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  maxTokens: number;
}
/** Why there is no usable answer. The service's own words are never passed on: they can quote the request. */
export type Failure =
  | "key-refused" | "no-credit" | "no-model" | "busy" | "daily-limit" | "unreachable" | "timeout"
  | "service-problem" | "bad-request" | "declined" | "too-long" | "bad-form" | "stopped" | "key-lost";
export type Reply =
  | { ok: true; answer: unknown; model: string; usage: Usage }
  /** `usage` is given when the service said what it charged. `sent` is false when it is certain nothing was. */
  | { ok: false; failure: Failure; sent: boolean; usage?: Usage; retryAfterMs?: number };

export const EXPLAIN: Record<Failure, string> = {
  "key-refused": "Your key was not accepted. Check it in Settings.",
  "no-credit": "Your account with this service has no credit left.",
  "no-model": "Your account cannot use this model. Choose another in Settings.",
  busy: "The AI service is busy. Try again in a few minutes.",
  "daily-limit": "The free amount for today is used up.",
  unreachable: "The AI service could not be reached. Try again.",
  timeout: "The answer took too long, so none of it was used.",
  "service-problem": "The AI service had a problem. Try again.",
  "bad-request": "The AI service did not accept the request.",
  declined: "The model declined to read these scenes. Your script and facts are unchanged.",
  "too-long": "The answer was too long and was cut off, so none of it was used.",
  "bad-form": "The answer was not in the expected form, so none of it was used.",
  stopped: "Stopped.",
  "key-lost": "The server could not open your saved key. Enter it again in Settings.",
};
/** Failures that often pass by themselves, and that cost nothing. */
export const PASSES: readonly Failure[] = ["busy", "service-problem", "unreachable"];

/** `Retry-After` in seconds or as a date. */
export function retryAfter(header: string | null | undefined, now: number): number | undefined {
  if (!header) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(header) ? Number(header) * 1_000 : /[a-z]/i.test(header) ? Date.parse(header) - now : 0;
  return ms > 0 ? Math.min(ms, 86_400_000) : undefined;
}

/** What an error answer means. Only its status and codes are read. */
export function failureOf(status: number, body: string): Failure {
  if (/"code":\s*"?(3036|4006)\b|daily free allocation|tokens per day|requests per day/i.test(body)) return "daily-limit";
  if (/insufficient_quota|billing_not_active/i.test(body)) return "no-credit";
  if (/"code":\s*"?5035\b|model_not_found|model_terms_required/i.test(body)) return "no-model";
  if (status === 401 || status === 403) return "key-refused";
  if (status === 402) return "no-credit";
  if (status === 404) return "no-model";
  if (status === 429) return "busy";
  if (status === 408 || status === 504) return "timeout";
  return status >= 500 ? "service-problem" : "bad-request";
}

export async function askChat(
  target: { baseUrl: string; key?: string; fetch?: typeof fetch; signal: AbortSignal; extra?: Record<string, unknown> },
  ask: Ask,
): Promise<Reply> {
  const send = target.fetch ?? fetch;
  let response: Response;
  let body: string;
  try {
    response = await send(`${target.baseUrl}/chat/completions`, {
      method: "POST",
      // A key must not follow a redirect to somewhere else.
      redirect: "error",
      signal: target.signal,
      headers: { "content-type": "application/json", ...(target.key ? { authorization: `Bearer ${target.key}` } : {}) },
      body: JSON.stringify({
        model: ask.model,
        messages: [{ role: "system", content: ask.system }, { role: "user", content: ask.prompt }],
        max_completion_tokens: ask.maxTokens,
        response_format: { type: "json_schema", json_schema: { name: "scene_findings", strict: true, schema: ask.schema } },
        ...target.extra,
      }),
    });
    body = await response.text();
  } catch {
    return { ok: false, failure: target.signal.aborted ? stoppedBy(target.signal) : "unreachable", sent: target.signal.aborted };
  }
  if (!response.ok) {
    const wait = retryAfter(response.headers.get("retry-after"), Date.now());
    return { ok: false, failure: failureOf(response.status, body), sent: response.status >= 500, ...(wait ? { retryAfterMs: wait } : {}) };
  }
  let data: Completion;
  try {
    data = JSON.parse(body) as Completion;
  } catch {
    return { ok: false, failure: "bad-form", sent: true };
  }
  const usage = usageOf(data);
  const choice = data.choices?.[0];
  const no = (failure: Failure): Reply => ({ ok: false, failure, sent: true, ...(usage ? { usage } : {}) });
  if (choice?.finish_reason === "length") return no("too-long");
  if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) return no("declined");
  const answer = parseAnswer(choice?.message?.content);
  return answer === undefined ? no("bad-form") : { ok: true, answer, model: data.model ?? ask.model, usage: usage ?? { input: 0, output: 0, cacheRead: 0 } };
}

export const stoppedBy = (signal: AbortSignal): Failure => ((signal.reason as Error | undefined)?.name === "TimeoutError" ? "timeout" : "stopped");

interface Completion {
  model?: string;
  choices?: { finish_reason?: string; message?: { content?: unknown; refusal?: unknown } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null };
}
function usageOf({ usage }: Completion): Usage | undefined {
  if (!usage || typeof usage.prompt_tokens !== "number" || typeof usage.completion_tokens !== "number") return undefined;
  const cacheRead = usage.prompt_tokens_details?.cached_tokens ?? 0;
  return { input: Math.max(0, usage.prompt_tokens - cacheRead), output: usage.completion_tokens, cacheRead };
}
/** Some small models wrap their JSON in a code fence. Some services hand back an object. */
export function parseAnswer(content: unknown): unknown {
  if (content !== null && typeof content === "object") return content;
  if (typeof content !== "string") return undefined;
  try {
    return JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * A model on the writer's own computer. Only that computer: a page must not be
 * able to send a script to another machine by way of this setting.
 */
export function localAddress(text: string): string {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    throw new Error("Write an address such as http://localhost:11434/v1.");
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error("Only a model on this computer can be used, such as http://localhost:11434/v1.");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}
