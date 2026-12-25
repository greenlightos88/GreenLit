import { useNavigate, Link } from "@tanstack/react-router";
import { UserButton } from "@clerk/react";
import { useMutation, useQuery } from "convex/react";
import { useRef, useState } from "react";
import { api } from "../../convex/_generated/api";
import { Icon } from "@/components/Icon";
import type { IconName } from "@/components/Icon";
import { readFile } from "@/writing/exports";
import { attempt, plural, say, useDestinations, when } from "./ui";

export function HomePage() {
  const projects = useQuery(api.workspace.home);
  const start = useMutation(api.workspace.start);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  /** Straight into the page. The project can be named later, from the page itself. */
  const begin = async (kind: "screenplay" | "markdown", from?: { title: string; text: string }) => {
    if (busy) return;
    setBusy(true);
    const made = await attempt(start({ kind, title: from?.title ?? "Untitled project", documentTitle: from?.title ?? (kind === "screenplay" ? "Screenplay" : "Notes"), ...(from ? { text: from.text } : {}) }));
    setBusy(false);
    if (made) void navigate({ to: "/p/$projectId/write/$documentId", params: made });
  };
  const open = async (chosen?: File) => {
    if (!chosen) return;
    const found = await readFile(chosen);
    if (typeof found === "string") say(found);
    else await begin(found.kind, found);
  };
  const starts: { label: string; note: string; icon: IconName; run: () => void }[] = [
    { label: "Write a screenplay", note: "Opens a blank page", icon: "script", run: () => void begin("screenplay") },
    { label: "Write notes or a treatment", note: "A Markdown document", icon: "pencil", run: () => void begin("markdown") },
    { label: "Open a file", note: "Fountain, Markdown, or text", icon: "download", run: () => file.current?.click() },
  ];
  useDestinations("home", () => starts.map((s) => ({ id: s.label, group: "Start", label: s.label, note: s.note, run: s.run })));

  return (
    <div className="home">
      <header className="g-top">
        <strong className="g-brand">GreenLit</strong>
        <div className="g-top-right"><Link to="/settings" className="g-icon" aria-label="Settings"><Icon name="settings" /></Link><UserButton /></div>
      </header>
      <main>
        <h1>{projects?.length ? "Your projects" : "Start with the page"}</h1>
        {projects && !projects.length ? <p className="lede">Write first. GreenLit reads your script as you go and keeps track of the story around it.</p> : null}
        <div className="home-start">
          {starts.map((s) => (
            <button key={s.label} type="button" onClick={s.run} disabled={busy}><Icon name={s.icon} /><span>{s.label}<small>{s.note}</small></span></button>
          ))}
          <input ref={file} type="file" hidden aria-label="Open a file" accept=".fountain,.spmd,.md,.markdown,.txt" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        {projects === undefined ? <p className="dim" role="status">Loading your projects…</p> : (
          <ul className="home-list">
            {projects.map((p) => (
              <li key={p._id}>
                <Link to="/p/$projectId" params={{ projectId: p._id }}>
                  <strong>{p.title}</strong>
                  <span>{p.main ? (p.main.kind === "screenplay" ? plural(p.main.pages, "page") : plural(p.main.words, "word")) : "Nothing written yet"}</span>
                  <small>{when(p.updatedAt)}</small>
                </Link>
                {p.main ? <Link className="g-button quiet" to="/p/$projectId/write/$documentId" params={{ projectId: p._id, documentId: p.main._id }}>Write</Link> : null}
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
