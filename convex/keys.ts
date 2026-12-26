"use node";
import Anthropic from "@anthropic-ai/sdk";
import { ConvexError, v } from "convex/values";
import type { FunctionReturnType } from "convex/server";
import { internal } from "./_generated/api";
import { anthropic } from "./anthropic";
import { action, internalAction } from "./_generated/server";
import { addressOf, providerOf } from "./domain/inference/catalog";
import type { Provider } from "./domain/inference/catalog";
import { failureOf } from "./domain/inference/chat";
import { currentVaultKey, open, ownerOf, seal, vaultKeys } from "./domain/inference/vault";

/**
 * Saves the caller's own key for one service. The key is checked with a free
 * request to that service, sealed, and never sent back to a browser. Only its
 * last four characters can be seen again.
 */
export const save = action({
  args: { provider: v.string(), key: v.string(), account: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ checked: boolean }> => {
    // Proves who is asking before anything is sent anywhere.
    const userId = await ctx.runMutation(internal.aiAccount.keyOwner, {});
    const provider = providerOf(args.provider);
    if (!provider) throw new ConvexError("Choose a service from the list.");
    const vault = vaultKeys(process.env.KEY_VAULT_KEYS);
    if (!currentVaultKey(vault)) throw new ConvexError("This server is not set up to keep keys.");
    const key = args.key.trim();
    if (!/^[\x21-\x7e]{16,400}$/.test(key)) throw new ConvexError("That does not look like a key. Copy it again from the service.");
    const account = provider.account ? (args.account ?? "").trim().toLowerCase() : undefined;
    if (provider.account && !provider.account.pattern.test(account ?? "")) throw new ConvexError(`Check the ${provider.account.label}.`);
    const state = await check(provider, key, account);
    if (state === "refused") throw new ConvexError(`${provider.name} did not accept that key. Nothing was saved.`);
    await ctx.runMutation(internal.aiAccount.storeKey, {
      userId, provider: provider.id, ...(account ? { account } : {}), ...(await seal(vault, ownerOf(userId, provider.id), key)), hint: key.slice(-4), state,
    });
    return { checked: state === "ok" };
  },
});

/** Asks for the list of models, which costs nothing. An unreachable service leaves the key unchecked, not refused. */
async function check(provider: Provider, key: string, account?: string): Promise<"ok" | "unchecked" | "refused"> {
  const signal = AbortSignal.timeout(15_000);
  try {
    if (provider.api === "anthropic") {
      await anthropic(key).models.list({ limit: 1 }, { signal });
      return "ok";
    }
    const response = await fetch(addressOf(provider, account, provider.checkUrl), { headers: { authorization: `Bearer ${key}` }, redirect: "error", signal });
    if (response.ok) return "ok";
    return failureOf(response.status, "") === "key-refused" || response.status === 400 ? "refused" : "unchecked";
  } catch (error) {
    return error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError ? "refused" : "unchecked";
  }
}

/**
 * Seals every key again with the first secret in KEY_VAULT_KEYS. Run it after
 * putting a new secret first: `bunx convex run keys:reseal`. When it returns 0
 * left, the old secret can be taken out.
 */
export const reseal = internalAction({
  args: {},
  handler: async (ctx): Promise<{ changed: number; left: number }> => {
    const vault = vaultKeys(process.env.KEY_VAULT_KEYS);
    const current = currentVaultKey(vault);
    if (!current) throw new ConvexError("KEY_VAULT_KEYS is not set.");
    let changed = 0;
    let left = 0;
    let cursor: string | null = null;
    do {
      const page: FunctionReturnType<typeof internal.aiAccount.sealedKeys> = await ctx.runQuery(internal.aiAccount.sealedKeys, { cursor });
      for (const row of page.rows) {
        if (row.vaultKey === current) continue;
        try {
          const owner = ownerOf(row.userId, row.provider);
          await ctx.runMutation(internal.aiAccount.replaceSeal, { id: row._id, was: row.sealed, ...(await seal(vault, owner, await open(vault, owner, row))) });
          changed++;
        } catch {
          left++;
        }
      }
      cursor = page.next;
    } while (cursor);
    return { changed, left };
  },
});
