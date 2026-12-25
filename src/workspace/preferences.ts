/** Theme, layout, and writing settings. Applied at once from this device, then kept with the account. */
import { create } from "zustand";

export const THEMES = { studio: "Studio", precision: "Precision", signal: "Signal", momentum: "Momentum" } as const;
export const DEFAULTS = {
  theme: "studio" as keyof typeof THEMES,
  mode: "system" as "system" | "light" | "dark",
  density: "comfortable" as "comfortable" | "compact",
  rail: true,
  motion: true,
  // Writing
  textSize: 100,
  numbers: true,
  spellcheck: true,
  typewriter: false,
  smartQuotes: false,
  dimOthers: false,
  hideWhileTyping: true,
  toolbar: false,
  outline: false,
  outlineTab: "scenes" as "scenes" | "people" | "history",
  context: false,
};
export type Preferences = typeof DEFAULTS;

const KEY = "greenlit.preferences";
/** Keeps only settings this version knows, with the type it expects. */
function known(values: Record<string, unknown>): Partial<Preferences> {
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => k in DEFAULTS && typeof v === typeof DEFAULTS[k as keyof Preferences])) as Partial<Preferences>;
}
function stored(): Partial<Preferences> {
  try {
    return known(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>);
  } catch {
    return {};
  }
}

/** Which panels are open follows the account to the next page opened, but never moves one already in use elsewhere. */
const PANELS = ["outline", "outlineTab", "context"] as const;

interface Store { values: Preferences; unsent: Partial<Preferences>; set(change: Partial<Preferences>): void; receive(values: Record<string, unknown>): void; sent(sent: Partial<Preferences>): void }
export const usePreferences = create<Store>((set, get) => {
  const keep = (values: Preferences) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(values));
    } catch {
      // The account copy still holds them.
    }
    return values;
  };
  let opened = false;
  return {
    values: { ...DEFAULTS, ...stored() },
    unsent: {},
    set: (change) => set({ values: keep({ ...get().values, ...change }), unsent: { ...get().unsent, ...change } }),
    receive: (received) => {
      const now = get().values;
      const mine = opened ? Object.fromEntries(PANELS.map((k) => [k, now[k]])) : {};
      opened = true;
      set({ values: keep({ ...now, ...known(received), ...mine, ...get().unsent }) });
    },
    sent: (done) => set({ unsent: Object.fromEntries(Object.entries(get().unsent).filter(([k, v]) => done[k as keyof Preferences] !== v)) }),
  };
});
export const usePreference = <K extends keyof Preferences>(key: K): Preferences[K] => usePreferences((s) => s.values[key]);
export const setPreference = (change: Partial<Preferences>): void => usePreferences.getState().set(change);
