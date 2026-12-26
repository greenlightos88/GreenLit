"use node";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { providerOf } from "./domain/inference/catalog";
import type { Usage } from "./domain/inference/catalog";
import { failureOf, parseAnswer, retryAfter, stoppedBy } from "./domain/inference/chat";
import type { Ask, Reply } from "./domain/inference/chat";
import { answerSchema } from "./domain/writing/extraction";

/** The address is given so that a setting in the environment cannot send keys elsewhere. */
export const anthropic = (apiKey: string) =>
  new Anthropic({ apiKey, authToken: null, baseURL: providerOf("anthropic")!.baseUrl, maxRetries: 0, logLevel: "off", fetchOptions: { redirect: "error" } });

export async function askAnthropic(key: string, ask: Omit<Ask, "schema"> & { effort: "low" | "medium" }, signal: AbortSignal): Promise<Reply> {
  try {
    const message = await anthropic(key).beta.messages.stream({
      model: ask.model,
      max_tokens: ask.maxTokens,
      system: ask.system,
      output_config: { effort: ask.effort, format: zodOutputFormat(answerSchema) },
      messages: [{ role: "user", content: ask.prompt }],
      // Haiku has no second model to turn to when it declines, and refuses the setting.
      ...(ask.model.startsWith("claude-haiku") ? {} : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const }),
    }, { signal }).finalMessage();
    const usage: Usage = {
      input: message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0), output: message.usage.output_tokens, cacheRead: message.usage.cache_read_input_tokens ?? 0,
    };
    if (message.stop_reason !== "end_turn") {
      const failure = message.stop_reason === "refusal" ? "declined" : message.stop_reason === "max_tokens" ? "too-long" : "bad-form";
      return { ok: false, failure, sent: true, usage };
    }
    const answer = parseAnswer(message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""));
    return answer === undefined ? { ok: false, failure: "bad-form", sent: true, usage } : { ok: true, answer, model: message.model, usage };
  } catch (error) {
    if (signal.aborted) return { ok: false, failure: stoppedBy(signal), sent: true };
    if (error instanceof Anthropic.APIConnectionError) return { ok: false, failure: "unreachable", sent: false };
    if (error instanceof Anthropic.APIError && error.status) {
      const wait = retryAfter(error.headers?.get("retry-after"), Date.now());
      const failure = error.type === "billing_error" || /credit balance/i.test(error.message) ? "no-credit" : failureOf(error.status, "");
      return { ok: false, failure, sent: error.status >= 500, ...(wait ? { retryAfterMs: wait } : {}) };
    }
    return { ok: false, failure: "service-problem", sent: true };
  }
}
