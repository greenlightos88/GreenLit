import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef } from "react";
import { api } from "../../convex/_generated/api";
import { usePreferences } from "./preferences";

/** Mounted once. Loads the account's settings and sends changes a moment after they are made. */
export function PreferenceSync() {
  const saved = useQuery(api.preferences.get);
  const save = useMutation(api.preferences.set);
  const unsent = usePreferences((s) => s.unsent);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (saved) usePreferences.getState().receive(saved); }, [saved]);
  useEffect(() => {
    if (!Object.keys(unsent).length) return;
    timer.current = setTimeout(() => {
      void save({ values: unsent as Record<string, string | number | boolean> }).then(() => usePreferences.getState().sent(unsent), () => undefined);
    }, 600);
    return () => clearTimeout(timer.current);
  }, [unsent, save]);
  return null;
}
