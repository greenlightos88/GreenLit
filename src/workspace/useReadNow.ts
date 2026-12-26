import { useEffect } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

/** Brings the story up to date with the script when a view of it opens, and every `again` ms while that is given. */
export function useReadNow(projectId: Id<"projects">, again?: number): void {
  const readNow = useMutation(api.writing.readNow);
  useEffect(() => {
    // The view shows the last reading if this fails, and the scheduled one follows.
    const read = () => void readNow({ projectId }).catch(() => undefined);
    read();
    if (!again) return;
    const timer = setInterval(read, again);
    return () => clearInterval(timer);
  }, [readNow, projectId, again]);
}
