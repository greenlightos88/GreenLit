/**
 * Seals a writer's API key before it is stored (AES-256-GCM). The secret that
 * opens it is only in the server's environment, so a copy of the database holds
 * nothing usable. Each sealed key is tied to its owner and service: moved to
 * another row, it does not open.
 *
 * KEY_VAULT_KEYS is a list of "id:base64" separated by commas. New keys are
 * sealed with the first. The rest only open older ones, which is how the secret
 * is changed without asking anyone for their key again.
 */
export interface Sealed { vaultKey: string; iv: string; sealed: string }
type VaultKeys = ReadonlyMap<string, Uint8Array<ArrayBuffer>>;

const encode = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const decode = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function vaultKeys(setting: string | undefined): VaultKeys {
  const keys = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const entry of (setting ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [, id, secret] = /^([\w-]{1,20}):(.+)$/.exec(entry) ?? [];
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    try {
      bytes = secret ? decode(secret) : undefined;
    } catch { /* reported below, without the value */ }
    if (!id || bytes?.length !== 32 || keys.has(id)) throw new Error("KEY_VAULT_KEYS is not set correctly.");
    keys.set(id, bytes);
  }
  return keys;
}
/** The id new keys are sealed with, or undefined when this server cannot keep keys. */
export const currentVaultKey = (keys: VaultKeys): string | undefined => keys.keys().next().value;

const cipher = (bytes: Uint8Array<ArrayBuffer>, use: "encrypt" | "decrypt") => crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [use]);
const bound = (owner: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`greenlit-key-1|${owner}`) as Uint8Array<ArrayBuffer>;

export async function seal(keys: VaultKeys, owner: string, secret: string): Promise<Sealed> {
  const vaultKey = currentVaultKey(keys);
  if (!vaultKey) throw new Error("This server is not set up to keep keys.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bound(owner) }, await cipher(keys.get(vaultKey)!, "encrypt"), new TextEncoder().encode(secret),
  );
  return { vaultKey, iv: encode(iv), sealed: encode(new Uint8Array(sealed)) };
}

export async function open(keys: VaultKeys, owner: string, row: Sealed): Promise<string> {
  const key = keys.get(row.vaultKey);
  if (!key) throw new Error("This key was sealed with a secret the server no longer has.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(row.iv), additionalData: bound(owner) }, await cipher(key, "decrypt"), decode(row.sealed));
  return new TextDecoder().decode(plain);
}
export const ownerOf = (userId: string, provider: string): string => `${userId}|${provider}`;
