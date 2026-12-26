/**
 * The AI services a writer can connect with their own key. The list is fixed in
 * code: a key is only ever sent to the address written here, so nobody can point
 * the server at another one. Prices and data rules were read from each service's
 * own documentation on 2026-12-25 (docs/architecture/AI-PROVIDERS-AND-COSTS.md).
 */
export interface Model {
  id: string;
  name: string;
  /** US dollars per million tokens, which is the same number as millionths of a dollar per token. */
  input: number;
  output: number;
  cacheRead: number;
  /** Replaces the service's own note where a model is handled differently. */
  dataNote?: string;
}
export type ProviderId = "anthropic" | "openai" | "groq" | "cloudflare";
export interface Provider {
  id: ProviderId;
  name: string;
  api: "anthropic" | "openai";
  /** `{account}` is filled with a checked account id. */
  baseUrl: string;
  /** Lists models without using any, so a key can be checked for free. Unused for Anthropic, whose library does it. */
  checkUrl?: string;
  account?: { label: string; pattern: RegExp };
  keyPage: string;
  dataNote: string;
  costNote?: string;
  models: Model[];
  quick: string;
  deep: string;
}

export const PROVIDERS: Record<ProviderId, Provider> = {
  anthropic: {
    id: "anthropic", name: "Anthropic", api: "anthropic", baseUrl: "https://api.anthropic.com",
    keyPage: "https://platform.claude.com/settings/keys",
    dataNote: "Anthropic deletes what is sent within 30 days and does not train on it.",
    models: [
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", input: 0.1, output: 0.5, cacheRead: 0.01 },
      { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", input: 2, output: 10, cacheRead: 0.1 },
      { id: "claude-opus-5-6", name: "Claude Opus 5.6", input: 4, output: 20, cacheRead: 0.2, dataNote: "Anthropic keeps requests to this model for 30 days and does not train on them." },
    ],
    quick: "claude-haiku-5-5", deep: "claude-sonnet-5-6",
  },
  openai: {
    id: "openai", name: "OpenAI", api: "openai", baseUrl: "https://api.openai.com/v1", checkUrl: "https://api.openai.com/v1/models",
    keyPage: "https://platform.openai.com/api-keys",
    dataNote: "OpenAI may keep what is sent for up to 30 days to check for abuse, and does not train on it.",
    models: [
      { id: "gpt-6-luna", name: "GPT-6 Luna", input: 0.1, output: 0.5, cacheRead: 0.01 },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", input: 1, output: 5, cacheRead: 0.1 },
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", input: 2, output: 10, cacheRead: 0.1 },
    ],
    quick: "gpt-6-luna", deep: "gpt-6.1-terra",
  },
  groq: {
    id: "groq", name: "Groq", api: "openai", baseUrl: "https://api.groq.com/openai/v1", checkUrl: "https://api.groq.com/openai/v1/models",
    keyPage: "https://console.groq.com/keys",
    dataNote: "Groq does not normally keep what is sent. It may log some for up to 30 days to look into faults or abuse, which you can turn off in your Groq account.",
    costNote: "Groq has a free plan with daily limits. On that plan the amounts here are what a paid plan would cost.",
    models: [
      { id: "openai/gpt-oss-20b", name: "GPT-OSS 20B", input: 0.17, output: 0.36, cacheRead: 0.09 },
      { id: "openai/gpt-oss-120b", name: "GPT-OSS 120B", input: 0.33, output: 0.71, cacheRead: 0.17 },
    ],
    quick: "openai/gpt-oss-20b", deep: "openai/gpt-oss-120b",
  },
  cloudflare: {
    id: "cloudflare", name: "Cloudflare Workers AI", api: "openai", baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1",
    checkUrl: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/models/search?per_page=1",
    account: { label: "Account ID", pattern: /^[0-9a-f]{32}$/ },
    keyPage: "https://dash.cloudflare.com/profile/api-tokens",
    dataNote: "Cloudflare does not keep what is sent and does not train on it.",
    costNote: "A free Cloudflare account can use a set amount each day, and then stops until midnight UTC. On that plan the amounts here are what a paid plan would cost.",
    models: [
      { id: "@cf/google/gemma-4-26b-a4b-it", name: "Gemma 4 26B", input: 0.1, output: 0.3, cacheRead: 0.1 },
      { id: "@cf/openai/gpt-oss-20b", name: "GPT-OSS 20B", input: 0.2, output: 0.3, cacheRead: 0.2 },
      { id: "@cf/openai/gpt-oss-120b", name: "GPT-OSS 120B", input: 0.35, output: 0.75, cacheRead: 0.35 },
    ],
    quick: "@cf/google/gemma-4-26b-a4b-it", deep: "@cf/openai/gpt-oss-120b",
  },
};
export const providerOf = (id: string): Provider | undefined => (Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id as ProviderId] : undefined);
export const modelOf = (provider: string, id: string): Model | undefined => providerOf(provider)?.models.find((m) => m.id === id);

/** Where requests go. Only the account id varies, and it cannot contain anything but its own characters. */
export function addressOf(provider: Provider, account?: string, url = provider.baseUrl): string {
  if (!provider.account) return url;
  if (!account || !provider.account.pattern.test(account)) throw new Error(`Check the ${provider.account.label}.`);
  return url.replace("{account}", account);
}

export interface Usage {
  /** Tokens read at full price. */
  input: number;
  output: number;
  cacheRead: number;
}
/** Millionths of a dollar, rounded up. */
export const costOf = (model: Pick<Model, "input" | "output" | "cacheRead">, usage: Usage): number =>
  Math.ceil(usage.input * model.input + usage.cacheRead * model.cacheRead + usage.output * model.output);
/** On the high side, so that a request set aside against the limit never turns out dearer. Script text measures 3.2 to 4.4. */
export const estimateTokens = (characters: number): number => Math.ceil(characters / 3);
/** The most a request can cost: its whole prompt, and an answer as long as allowed. */
export const mostItCanCost = (model: Model, promptChars: number, maxTokens: number): number =>
  costOf(model, { input: estimateTokens(promptChars), output: maxTokens, cacheRead: 0 });

export const DEFAULT_LIMIT_MICROS = 2_000_000;
export const HIGHEST_LIMIT_MICROS = 200_000_000;
export const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7);
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);
/** Shortly after the next midnight UTC, when free daily amounts start again. */
export const nextDay = (at: number): number => Date.parse(`${dayOf(at)}T00:00:00Z`) + 86_400_000 + 5 * 60_000;
