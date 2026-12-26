/**
 * A model running on this computer (Ollama, LM Studio, llama.cpp). The page
 * talks to it directly, so scenes go from the browser to the model and to no
 * other machine. The address is kept on this device only.
 */
import type { ConvexReactClient } from "convex/react";
import { create } from "zustand";
import { askChat, localAddress } from "@domain/inference/chat";
import { answerJsonSchema } from "@domain/writing/extraction";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { message } from "@/writing/sync";

export interface LocalModel { on: boolean; url: string; model: string }
const KEY = "greenlit.local-model";
const START: LocalModel = { on: false, url: "http://localhost:11434/v1", model: "" };
/** A small computer can take several minutes over a few scenes. */
const TIMEOUT_MS = 20 * 60_000;

function stored(): LocalModel {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<LocalModel>;
    return { on: saved.on === true, url: typeof saved.url === "string" ? localAddress(saved.url) : START.url, model: typeof saved.model === "string" ? saved.model : "" };
  } catch {
    return START;
  }
}
export const useLocalModel = create<LocalModel>(() => stored());
export function setLocalModel(change: Partial<LocalModel>): void {
  useLocalModel.setState(change);
  const { on, url, model } = useLocalModel.getState();
  try {
    localStorage.setItem(KEY, JSON.stringify({ on, url, model }));
  } catch {
    // It works until the page is closed.
  }
}

/** The models that program offers. */
export async function localModels(address: string): Promise<string[]> {
  const url = localAddress(address);
  let response: Response;
  try {
    response = await fetch(`${url}/models`, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(8_000) });
  } catch {
    throw new Error("Nothing answered. Check that the program is running and allows this page to use it.");
  }
  const body = (await response.json().catch(() => null)) as { data?: { id?: unknown }[] } | null;
  const models = body?.data?.flatMap((m) => (typeof m.id === "string" ? [m.id] : [])) ?? [];
  if (!response.ok || !models.length) throw new Error("It answered, but it has no models yet.");
  return models;
}

interface Reading { documentId: Id<"writingDocuments"> | null; left: number; error?: string }
export const useLocalReading = create<Reading>(() => ({ documentId: null, left: 0 }));
let stop: AbortController | undefined;
export const stopLocalReading = (): void => stop?.abort();

/** Reads every new scene, a few at a time. It goes on while the writer works elsewhere in the app. */
export async function readLocally(convex: ConvexReactClient, documentId: Id<"writingDocuments">): Promise<void> {
  if (useLocalReading.getState().documentId) return;
  const { url, model } = useLocalModel.getState();
  const halt = new AbortController();
  stop = halt;
  useLocalReading.setState({ documentId, left: 0, error: undefined });
  try {
    while (!halt.signal.aborted) {
      const asked = await convex.mutation(api.reader.prepare, { documentId, model });
      if (!asked) break;
      useLocalReading.setState({ left: asked.scenes + asked.left });
      const reply = await askChat(
        { baseUrl: localAddress(url), signal: AbortSignal.any([halt.signal, AbortSignal.timeout(TIMEOUT_MS)]), extra: { reasoning_effort: "low" } },
        { model, system: asked.system, prompt: asked.prompt, schema: answerJsonSchema(), maxTokens: 6_000 },
      );
      const kept = await convex.mutation(api.reader.submit, { runId: asked.runId, ...(reply.ok ? { answer: reply.answer, usage: reply.usage } : { failure: reply.failure }) });
      // The same scenes would only fail again.
      if (!kept) break;
    }
  } catch (error) {
    useLocalReading.setState({ error: message(error) });
  } finally {
    stop = undefined;
    useLocalReading.setState({ documentId: null, left: 0 });
  }
}
