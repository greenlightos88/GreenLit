import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { UserButton } from "@clerk/react";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { classify, titlePage } from "@domain/writing/lines";
import { buildMemory, searchMemory } from "@domain/writing/memory";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { Icon } from "@/components/Icon";
import type { IconName } from "@/components/Icon";
import { pageHtml } from "@/writing/exports";
import { setPreference, usePreference } from "./preferences";
import { Decisions } from "./project/Decisions";
import { AddFact, FactDialog, Facts } from "./project/Facts";
import { Pitch } from "./project/Pitch";
import { Review } from "./project/Review";
import { needsYou, ProjectData, useProject } from "./project/shared";
import type { Kind, Workspace } from "./project/shared";
import { Beats, People, Places, Scenes, Timeline } from "./project/Story";
import { attempt, Dialog, Menu, openPalette, plural, say, useDestinations, when } from "./ui";
import { useReadNow } from "./useReadNow";

export function ProjectPage() {
  const projectId = useParams({ strict: false }).projectId as Id<"projects">;
  const workspace = useQuery(api.story.getWorkspace, { projectId });
  useReadNow(projectId);
  if (!workspace) return <div className="proj"><header className="g-top"><Link to="/" className="g-brand">GreenLit</Link></header><main className="sheet"><section role="status" className="dim">Opening…</section></main></div>;
  return <ProjectData value={workspace}><Project key={projectId} /></ProjectData>;
}

interface Part { id: string; label: string; icon: IconName; count?: number; alert?: boolean; body: ReactNode }

/** Sections appear once there is something in them, so a new project starts with the page and little else. */
function useParts(w: Workspace, open: (key: string) => void, add: (kind?: Kind) => void): Part[] {
  const disagree = w.facts.filter(needsYou).length;
  const pending = w.claims.filter((c) => c.state === "pending").length;
  const story = w.story;
  const started = Boolean(w.claims.length || w.facts.length);
  const hasBeats = w.claims.some((c) => c.type === "story-beat") || w.facts.some((f) => f.kind === "story-beat");
  const parts: (Part | false | null | undefined)[] = [
    started && { id: "review", label: "Review", icon: "review", count: pending + disagree, alert: disagree > 0, body: <Review /> },
    started && { id: "facts", label: "Facts", icon: "facts", count: w.facts.length, body: <Facts onOpen={open} onAdd={add} /> },
    story && story.scenes.length > 0 && { id: "scenes", label: "Scenes", icon: "script", count: story.scenes.length, body: <Scenes /> },
    hasBeats && { id: "beats", label: "Beats", icon: "beats", body: <Beats onOpen={open} onAdd={() => add("story-beat")} /> },
    story && story.people.length > 0 && { id: "people", label: "People", icon: "users", count: story.people.length, body: <People onOpen={open} /> },
    story && story.places.length > 0 && { id: "places", label: "Places", icon: "place", count: story.places.length, body: <Places onOpen={open} /> },
    story && new Set(story.scenes.map((s) => s.day)).size > 1 && { id: "timeline", label: "Timeline", icon: "clock", body: <Timeline /> },
    started && { id: "pitch", label: "Pitch", icon: "compile", body: <Pitch onAdd={add} /> },
    started && { id: "decisions", label: "Decisions", icon: "undo", body: <Decisions onOpen={open} /> },
  ];
  return parts.filter((p) => p !== undefined && p !== null && p !== false);
}

function Project() {
  const w = useProject();
  const navigate = useNavigate();
  const rail = usePreference("rail");
  const [fact, setFact] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ kind?: Kind } | null>(null);
  const parts = useParts(w, setFact, (kind) => setAdding(kind ? { kind } : {}));
  const at = useScrollSpy(["top", ...parts.map((p) => p.id)].join(" "));
  useEffect(() => {
    document.title = `${w.project.title} · GreenLit`;
    return () => { document.title = "GreenLit"; };
  }, [w.project.title]);

  const memory = useMemo(() => (w.story ? buildMemory({ story: { ...w.story, claims: [] }, revision: w.main!.revision, facts: w.facts, claims: w.claims.map((claim) => ({ claim, state: claim.state })) }) : []), [w]);
  const go = (id: string) => document.getElementById(id)?.scrollIntoView();
  const write = (scene?: number) => w.main && void navigate({ to: "/p/$projectId/write/$documentId", params: { projectId: w.project._id, documentId: w.main._id }, search: scene ? { scene } : {} });
  useDestinations("project", (query) => [
    ...(w.main ? [{ id: "write", group: "This project", label: `Write ${w.main.title}`, run: () => write() }] : []),
    ...parts.map((p) => ({ id: p.id, group: "This project", label: p.label, run: () => go(p.id) })),
    { id: "add-fact", group: "This project", label: "Add a fact", run: () => setAdding({}) },
    ...w.documents.filter((d) => !d.isMain).map((d) => ({ id: d._id, group: "This project", label: d.title, run: () => void navigate({ to: "/p/$projectId/write/$documentId", params: { projectId: w.project._id, documentId: d._id } }) })),
    ...(query ? searchMemory(memory, query, 24) : []).map((m) => ({
      id: m.id, group: { fact: "Story facts", scene: "Scenes", claim: "Suggestions", dismissed: "Dismissed" }[m.kind], label: m.title, note: m.text,
      run: () => (m.source.objectKey ? setFact(m.source.objectKey) : m.kind === "scene" ? write(w.story!.scenes.find((s) => s.key === m.source.sceneKey)?.order) : go("review")),
    })),
  ]);

  return (
    <div className="proj" data-rail={rail}>
      <header className="g-top">
        <Link to="/" className="g-brand">GreenLit</Link>
        <span className="proj-name">{at === "top" ? "" : w.project.title}</span>
        <div className="g-top-right">
          <button type="button" className="g-icon wide-only" aria-label="Section list" aria-pressed={rail} onClick={() => setPreference({ rail: !rail })}><Icon name="panel-left" /></button>
          <button type="button" className="g-icon" aria-label="Go to anything" title="Go to anything" onClick={openPalette}><Icon name="search" /></button>
          <Link to="/settings" className="g-icon" aria-label="Settings"><Icon name="settings" /></Link>
          <UserButton />
        </div>
      </header>
      <nav className="rail" aria-label="Sections">
        <a href="#top" aria-current={at === "top" ? "true" : undefined}><Icon name="home" />Overview</a>
        {parts.map((p) => <a key={p.id} href={`#${p.id}`} aria-current={at === p.id ? "true" : undefined}><Icon name={p.icon} />{p.label}{p.count ? <b className={p.alert ? "alert" : ""}>{p.count}</b> : null}</a>)}
      </nav>
      <main className="sheet">
        <Hero pending={parts.find((p) => p.id === "review")?.count ?? 0} />
        {parts.map((p) => <PartBody key={p.id}>{p.body}</PartBody>)}
      </main>
      {w.main || parts.length ? (
        <nav className="tabbar" aria-label="Sections">
          {w.main ? <Link to="/p/$projectId/write/$documentId" params={{ projectId: w.project._id, documentId: w.main._id }}><Icon name="pencil" />Write</Link> : null}
          {parts.filter((p) => ["review", "facts", "scenes", "pitch"].includes(p.id)).map((p) => <a key={p.id} href={`#${p.id}`} aria-current={at === p.id ? "true" : undefined}><Icon name={p.icon} />{p.label}{p.id === "review" && p.count ? <b>{p.count}</b> : null}</a>)}
        </nav>
      ) : null}
      {fact ? <FactDialog objectKey={fact} onClose={() => setFact(null)} /> : null}
      {adding ? <AddFact {...adding} onClose={() => setAdding(null)} /> : null}
    </div>
  );
}
const PartBody = ({ children }: { children: ReactNode }) => children;

function Hero({ pending }: { pending: number }) {
  const { project, main, documents, facts, claims } = useProject();
  const navigate = useNavigate();
  const create = useMutation(api.writing.createDocument);
  const update = useMutation(api.workspace.updateProject);
  const [managing, setManaging] = useState(false);
  const premise = facts.find((f) => f.kind === "premise");
  const first = main ?? documents[0];
  const page = useQuery(api.writing.firstPage, first ? { documentId: first._id } : "skip");
  const kind = documents.find((d) => d._id === first?._id)?.kind ?? "screenplay";
  const lines = page && kind === "screenplay" ? page.split("\n") : [];
  const scriptTitle = lines.length ? titlePage(lines, classify(lines)).title?.replace(/[*_]/g, "") : undefined;
  const open = (documentId: Id<"writingDocuments">) => void navigate({ to: "/p/$projectId/write/$documentId", params: { projectId: project._id, documentId } });
  const add = async (k: "screenplay" | "markdown", title: string) => {
    const id = await attempt(create({ projectId: project._id, title, kind: k }));
    if (id) open(id);
  };
  const others = documents.filter((d) => d._id !== first?._id);
  return (
    <section className="hero" id="top">
      <div>
        <h1>
          <textarea
            key={project.title} aria-label="Project title" defaultValue={project.title} rows={1} maxLength={160} spellCheck={false}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); if (e.key === "Escape") e.currentTarget.value = project.title; e.currentTarget.blur(); } }}
            onBlur={(e) => {
              const title = e.currentTarget.value.trim();
              if (title && title !== project.title) void attempt(update({ projectId: project._id, title }));
              else e.currentTarget.value = project.title;
            }}
          />
        </h1>
        {scriptTitle && scriptTitle !== project.title && project.title === "Untitled project"
          ? <button type="button" className="g-link" onClick={() => void attempt(update({ projectId: project._id, title: scriptTitle }))}>Name it “{scriptTitle}”, from your title page</button> : null}
        {premise ? <p className="premise">{String(premise.fields.text)}</p> : null}
        <div className="g-actions">
          {first ? <Link className="g-button main" to="/p/$projectId/write/$documentId" params={{ projectId: project._id, documentId: first._id }}><Icon name="pencil" />{first.words ? "Keep writing" : "Start writing"}</Link>
            : <button type="button" className="g-button main" onClick={() => void add("screenplay", "Screenplay")}><Icon name="pencil" />Start writing</button>}
          {pending ? <a className="g-button" href="#review">Review {pending}</a> : null}
        </div>
        {first ? <p className="stats">{kind === "screenplay" ? `${plural(first.pages, "page")}, ` : ""}{plural(first.words, "word")}. Revision {first.revision}.</p> : null}
        {!claims.length && !facts.length ? <p className="none" style={{ marginTop: 22 }}>People, places, and beats appear here as you write. There is nothing to fill in first.</p> : null}
      </div>
      {first ? (
        <Link className={`hero-page ${kind}`} to="/p/$projectId/write/$documentId" params={{ projectId: project._id, documentId: first._id }} aria-label={`Open ${first.title}`}>
          <div aria-hidden="true" className={`paper ${kind}`} dangerouslySetInnerHTML={{ __html: page ? pageHtml(page, kind).replace(/<(\/?)(a|input)\b/g, "<$1span") : "" }} />
        </Link>
      ) : null}
      <div className="docs">
        {others.map((d) => <Link key={d._id} className="g-link" to="/p/$projectId/write/$documentId" params={{ projectId: project._id, documentId: d._id }}>{d.title}</Link>)}
        <Menu label="New document" className="g-button quiet small" up items={[
          { label: "Notes or treatment", note: "Markdown", icon: "pencil", run: () => void add("markdown", "Notes") },
          { label: "Another screenplay", icon: "script", run: () => void add("screenplay", "Screenplay") },
        ]}><Icon name="plus" />New document</Menu>
        <button type="button" className="g-button quiet small" onClick={() => setManaging(true)}>Manage</button>
      </div>
      {managing ? <Documents onClose={() => setManaging(false)} /> : null}
    </section>
  );
}

function Documents({ onClose }: { onClose: () => void }) {
  const { project } = useProject();
  const documents = useQuery(api.writing.listDocuments, { projectId: project._id });
  const update = useMutation(api.writing.updateDocument);
  const details = useMutation(api.workspace.updateProject);
  return (
    <Dialog title="Documents" onClose={onClose}>
      <ul className="rows">
        {documents?.map((d) => (
          <li key={d._id}>
            <span className="what"><strong>{d.title}</strong><small>{d.deletedAt ? "Deleted" : d.isMain ? "Main script. The story is read from this one." : d.kind === "screenplay" ? "Screenplay" : "Markdown"} · {when(d.updatedAt)}</small></span>
            {d.deletedAt ? <button type="button" className="g-button small" onClick={() => void attempt(update({ documentId: d._id, deleted: false }))}>Bring back</button> : (
              <Menu label={`Actions for ${d.title}`} items={[
                d.kind === "screenplay" && !d.isMain && { label: "Make this the main script", run: () => void attempt(update({ documentId: d._id, isMain: true })) },
                { label: "Delete", note: "You can bring it back from here", run: async () => { if (await attempt(update({ documentId: d._id, deleted: true }).then(() => true))) say(`${d.title} was deleted.`, () => void attempt(update({ documentId: d._id, deleted: false }))); } },
              ]}><Icon name="more" /></Menu>
            )}
          </li>
        ))}
      </ul>
      <h3>For the pitch</h3>
      <div className="versus">
        {(["format", "genre"] as const).map((k) => (
          <label className="g-field" key={k}><span>{k === "format" ? "Format" : "Genre"}</span>
            <input defaultValue={project[k] ?? ""} placeholder={k === "format" ? "Feature film" : "Drama"} onBlur={(e) => { if (e.target.value.trim() !== (project[k] ?? "")) void attempt(details({ projectId: project._id, [k]: e.target.value })); }} />
          </label>
        ))}
      </div>
    </Dialog>
  );
}

/** The section nearest the top of the screen. */
function useScrollSpy(ids: string): string {
  const [at, setAt] = useState("top");
  useEffect(() => {
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const list = ids.split(" ");
        const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4 && scrollY > 0;
        setAt(end ? list.at(-1)! : list.findLast((id) => (document.getElementById(id)?.getBoundingClientRect().top ?? 1e9) < innerHeight * 0.35) ?? "top");
      });
    };
    look();
    addEventListener("scroll", look, { passive: true });
    addEventListener("resize", look);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", look);
      removeEventListener("resize", look);
    };
  }, [ids]);
  return at;
}
