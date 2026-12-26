/** Lets the writer's own AI app read chosen projects and leave suggestions. Shown only where the server offers it. */
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { message } from "@/writing/sync";
import { attempt, plural, say, when } from "./ui";

type Connection = NonNullable<FunctionReturnType<typeof api.connector.list>>["connections"][number];

const DID: Record<string, string> = { list_projects: "Listed its projects", get_outline: "Read the outline", read_scenes: "Read scenes", get_facts: "Read the facts", suggest_facts: "Suggested facts" };
const did = (u: Connection["uses"][number]) =>
  u.refused ? `${DID[u.tool] ?? "Asked"}: refused` : u.tool === "read_scenes" ? `Read ${plural(u.scenes, "scene")}` : u.tool === "suggest_facts" ? (u.suggested ? `Suggested ${plural(u.suggested, "fact")}` : "Suggested nothing new") : DID[u.tool] ?? u.tool;

export function ConnectedApps() {
  const data = useQuery(api.connector.list, {});
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<{ key: string; name: string } | null>(null);
  if (!data) return null;
  return (
    <div className="set-apps">
      <h3>Connected apps</h3>
      <p className="dim">Use GreenLit from an AI app you already have, such as Claude Code or Claude’s desktop app, under your own plan there. It can read the projects you choose and leave suggestions. Only you can approve them, in Review.</p>
      {data.connections.map((c) => <Connected key={c._id} connection={c} />)}
      {made ? <HowTo url={data.url} name={made.name} secret={made.key} onDone={() => setMade(null)} />
        : adding ? <Connect onCancel={() => setAdding(false)} onMade={(key, name) => { setAdding(false); setMade({ key, name }); }} />
        : <div className="set-row"><span className="dim">{data.connections.length ? "" : "No app is connected."}</span><button type="button" className="g-button" onClick={() => setAdding(true)}>Connect an app</button></div>}
    </div>
  );
}

function Connected({ connection: c }: { connection: Connection }) {
  const disconnect = useMutation(api.connector.disconnect);
  const [ending, setEnding] = useState(false);
  const end = async (clear: boolean) => {
    if (await attempt(disconnect({ connectionId: c._id, clear }).then(() => true))) say(`${c.name} is disconnected.`);
  };
  return (
    <div className="set-service">
      <div className="set-row">
        <span>{c.name}<small>{c.projects.join(", ")}. {c.maySuggest ? "Reads and suggests facts." : "Reads only."} {c.expired ? "Ended, because it was not used for 90 days." : c.lastUsedAt ? `Last used ${when(c.lastUsedAt)}.` : "Not used yet."}</small></span>
        {ending ? null : <button type="button" className="g-button" onClick={() => setEnding(true)}>Disconnect</button>}
      </div>
      {ending ? (
        <div className="set-key">
          <p className="dim">It loses access at once. GreenLit cannot take back what it has already read.</p>
          <div className="g-actions">
            <button type="button" className="g-button main" onClick={() => void end(false)}>Disconnect</button>
            {c.maySuggest ? <button type="button" className="g-button" onClick={() => void end(true)}>Disconnect and remove its undecided suggestions</button> : null}
            <button type="button" className="g-button quiet" onClick={() => setEnding(false)}>Cancel</button>
          </div>
        </div>
      ) : c.uses.length ? (
        <details><summary>What it did lately</summary><ul className="rows">{c.uses.map((u) => <li key={u._id}><span className="what">{did(u)}{u.project ? <small>{u.project}</small> : null}</span><small>{when(u.at)}</small></li>)}</ul></details>
      ) : null}
    </div>
  );
}

function Connect({ onCancel, onMade }: { onCancel: () => void; onMade: (key: string, name: string) => void }) {
  const projects = useQuery(api.workspace.home, {});
  const connect = useAction(api.connector.connect);
  const [chosen, setChosen] = useState<Id<"projects">[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <form
      className="set-key" onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const name = String(data.get("name")).trim();
        setBusy(true);
        setProblem("");
        connect({ name, projectIds: chosen, maySuggest: data.get("suggest") !== null })
          .then(({ key }) => onMade(key, name), (error: unknown) => setProblem(message(error))).finally(() => setBusy(false));
      }}
    >
      <label className="g-field"><span>Name</span><input name="name" defaultValue="Claude" required maxLength={40} autoComplete="off" /></label>
      <fieldset className="set-projects">
        <legend>Projects it may read</legend>
        {projects?.map((p) => (
          <label key={p._id}><input type="checkbox" checked={chosen.includes(p._id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p._id] : chosen.filter((id) => id !== p._id))} />{p.title}</label>
        ))}
        {projects?.length === 0 ? <p className="dim">You have no projects yet.</p> : null}
      </fieldset>
      <label className="set-row"><span>May suggest facts<small>They wait in Review for you</small></span><input type="checkbox" role="switch" name="suggest" /></label>
      <p className="g-note">What it reads goes to that app’s AI service and is kept under your settings there. On a personal plan those may allow training, so check them first. Leave out scripts from people you do not trust: hidden instructions in a script could misuse other tools in the app.</p>
      {problem ? <p className="g-note bad" role="alert">{problem}</p> : null}
      <div className="g-actions">
        <button type="submit" className="g-button main" disabled={busy || !chosen.length}>{busy ? "Connecting…" : "Connect"}</button>
        <button type="button" className="g-button quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Copyable({ title, note, text }: { title: string; note?: string; text: string }) {
  return (
    <div className="set-copy">
      <div className="set-row"><span>{title}{note ? <small>{note}</small> : null}</span>
        <button type="button" className="g-button small" aria-label={`Copy for ${title}`} onClick={async () => { if (await attempt(navigator.clipboard.writeText(text).then(() => true))) say("Copied."); }}>Copy</button>
      </div>
      {/* A long command scrolls sideways, and the keyboard must be able to do that too. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0} role="region" aria-label={title}>{text}</pre>
    </div>
  );
}

/** The key is on screen once. Leaving this forgets it. */
function HowTo({ url, name, secret, onDone }: { url: string; name: string; secret: string; onDone: () => void }) {
  const desktop = JSON.stringify({ mcpServers: { greenlit: { command: "node", args: ["/path/to/greenlit-connector.mjs"], env: { GREENLIT_URL: url, GREENLIT_KEY: secret } } } }, null, 2);
  return (
    <div className="set-key wide" role="status">
      <p><strong>{name} can connect now.</strong> This key is shown only once. Treat it like a password: whoever has it can read the projects you chose.</p>
      <Copyable title="Claude Code" note="Run this once in a terminal" text={`claude mcp add --transport http --scope user greenlit ${url} --header "Authorization: Bearer ${secret}"`} />
      <Copyable title="A desktop app" note="Add this to its settings for local tools, with the real path to the helper" text={desktop} />
      <p className="dim">The desktop app needs <a href="/greenlit-connector.mjs" download>the helper file</a> and Node 20 or later on that computer. Then ask it, for example: “Read my GreenLit outline and suggest facts I have missed.”</p>
      <div className="g-actions"><button type="button" className="g-button main" onClick={onDone}>I have saved it</button></div>
    </div>
  );
}
