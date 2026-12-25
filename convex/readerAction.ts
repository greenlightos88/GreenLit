"use node";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { AI_MODEL, SYSTEM, answerSchema } from "./domain/writing/extraction";

/** Sends one batch of scenes to the model. The key comes from the deployment and never reaches a browser. */
export const run = internalAction({
  args: { runId: v.id("aiRuns"), prompt: v.string() },
  handler: async (ctx, { runId, prompt }) => {
    if (!(await ctx.runMutation(internal.reader.begin, { runId }))) return;
    const fail = (error: string) => ctx.runMutation(internal.reader.finish, { runId, error });
    try {
      const client = new Anthropic({ timeout: 8 * 60_000, maxRetries: 2 });
      const message = await client.beta.messages.stream({
        model: AI_MODEL,
        max_tokens: 32_000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SYSTEM,
        output_config: { effort: "medium", format: zodOutputFormat(answerSchema) },
        messages: [{ role: "user", content: prompt }],
      }).finalMessage();
      if (message.stop_reason !== "end_turn") {
        await fail(REASONS[message.stop_reason ?? ""] ?? "The model stopped early, so none of its answer was used.");
        return;
      }
      const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      let answer: unknown;
      try {
        answer = JSON.parse(text);
      } catch {
        await fail("The answer was cut off, so none of it was used.");
        return;
      }
      await ctx.runMutation(internal.reader.finish, {
        runId, answer, servedBy: message.model, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens,
      });
    } catch (error) {
      await fail(explain(error));
    }
  },
});

const REASONS: Record<string, string> = {
  refusal: "The model declined to read these scenes. Your script and facts are unchanged.",
  max_tokens: "The answer was too long and was cut off, so none of it was used.",
  schema_enforcement_failed: "The answer was not in the expected form, so none of it was used. Try again.",
};

/** What the creator can do about it. The provider's own message stays out of the page: it can quote the request. */
function explain(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return "The server’s AI key was not accepted.";
  if (error instanceof Anthropic.RateLimitError) return "The AI service is busy. Try again in a few minutes.";
  if (error instanceof Anthropic.BadRequestError) return "The AI service did not accept the request.";
  if (error instanceof Anthropic.APIConnectionError) return "The AI service could not be reached. Try again.";
  if (error instanceof Anthropic.APIError) return "The AI service had a problem. Try again.";
  return "The reading failed. Try again.";
}
