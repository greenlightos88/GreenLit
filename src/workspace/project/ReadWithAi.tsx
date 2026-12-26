/** Optional reading by a model. Says what is sent, to whom, and what it costs, and sends nothing until asked. */
import { Link } from "@tanstack/react-router";
import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { readLocally, stopLocalReading, useLocalModel, useLocalReading } from "../localModel";
import { attempt, Dialog, money, plural, when } from "../ui";
import { useProject } from "./shared";

type Run = FunctionReturnType<typeof api.reader.runs>[number];
type Props = { documentId: Id<"writingDocuments"> };

export function ReadWithAi({ documentId, onClose }: Props & { onClose: () => void }) {
  const local = useLocalModel((s) => s.on);
  const runs = useQuery(api.reader.runs, { documentId });
  const earlier = runs?.filter((r) => r.status !== "queued" && r.status !== "running").slice(0, 5);
  return (
    <Dialog title="Read with AI" onClose={onClose}>
      <p>A model reads your scenes and suggests what fixed rules cannot see: what people want, what they hide, how relationships turn. Each suggestion must quote your script, and each one waits for your decision. It cannot change your script or your facts.</p>
      {local ? <Local documentId={documentId} /> : <Hosted documentId={documentId} runs={runs ?? []} />}
      {earlier?.length ? (
        <div>
          <h3>Earlier readings</h3>
          <ul className="rows">{earlier.map((r) => <li key={r._id}><span className="what">{plural(r.scenes.length, "scene")}, revision {r.revision}<small>{outcome(r)}</small></span><small>{when(r.createdAt)}</small></li>)}</ul>
        </div>
      ) : null}
    </Dialog>
  );
}

const outcome = (r: Run): string => {
  const cost = r.costMicros ? ` ${r.costIsGuess ? "Counted as at most" : "Cost"} ${money(r.costMicros)}.` : "";
  if (r.status !== "done") return `${r.error ?? "Stopped."}${cost}`;
  return `${r.model}${r.automatic ? ", automatic" : ""}. ${plural(r.found, "suggestion")}.${r.dropped ? ` ${r.dropped} left out because ${r.dropped === 1 ? "its quote was" : "their quotes were"} not in the script.` : ""}${cost}`;
};

function Hosted({ documentId, runs }: Props & { runs: Run[] }) {
  const { project } = useProject();
  const [closer, setCloser] = useState(false);
  const depth = closer ? "deep" : "quick";
  const plan = useQuery(api.reader.plan, { documentId, depth });
  const consent = useMutation(api.reader.setConsent);
  const request = useMutation(api.reader.request);
  const cancel = useMutation(api.reader.cancel);
  // One key per opening: pressing twice cannot send twice.
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  if (!plan) return <p className="dim" role="status">Checking…</p>;
  const { service, next } = plan;
  if (!service) return <p className="g-note">No AI service is set up, so nothing can be sent. Everything else works without one. <Link to="/settings" hash="ai">Set one up in Settings</Link></p>;
  const active = runs.filter((r) => r.status === "queued" || r.status === "running");
  const waiting = active.every((r) => r.status === "queued") ? active.find((r) => r.error)?.error : undefined;
  const allow = (allowed: boolean, automatic?: boolean) => void attempt(consent({ projectId: project._id, allowed, provider: service.id, ...(automatic === undefined ? {} : { automatic }) }));
  return (
    <>
      <dl className="fields">
        <div><dt>What is sent</dt><dd>{next.scenes ? `${plural(next.scenes, "scene")} (about ${plural(Math.round(next.characters / 5.5), "word")}), with related approved facts and scene summaries` : "Nothing. Every scene has been read."}</dd></div>
        <div><dt>Sent to</dt><dd>{service.name}, {service.model}{service.kind === "own" ? ", with your key" : ""}. {service.dataNote}</dd></div>
        {next.scenes && (service.kind === "own" || service.costNote) ? <div><dt>Cost</dt><dd>{service.kind === "own" ? `${next.micros < 10_000 ? "Less than $0.01" : `About ${money(next.micros)}`}, paid to ${service.name} by you.` : ""} {service.costNote ?? ""}</dd></div> : null}
        {plan.waiting > next.scenes ? <div><dt>Left for next time</dt><dd>{plural(plan.waiting - next.scenes, "scene")}</dd></div> : null}
      </dl>
      {active.length ? (
        <p className="g-note" role="status">{waiting ?? `Reading ${plural(active.reduce((n, r) => n + r.scenes.length, 0), "scene")}… You can close this and keep writing.`} <button type="button" className="g-button small" onClick={() => void attempt(cancel({ documentId }))}>Stop</button></p>
      ) : plan.allowedAt ? (
        <>
          <div className="g-actions">
            <button
              type="button" className="g-button main" disabled={!next.scenes}
              onClick={async () => { await attempt(request({ documentId, requestKey, depth })); setRequestKey(crypto.randomUUID()); }}
            >{next.scenes ? `Read ${plural(next.scenes, "scene")}` : "Nothing new to read"}</button>
            <button type="button" className="g-button quiet" onClick={() => allow(false)}>Stop allowing</button>
          </div>
          {service.kind === "own" ? <label className="set-row"><span>Read more closely<small>A stronger model reads the scenes again. It costs more.</small></span><input type="checkbox" role="switch" checked={closer} onChange={(e) => setCloser(e.target.checked)} /></label> : null}
          <label className="set-row"><span>Read new scenes by itself<small>A few minutes after you stop writing{service.kind === "own" ? ", inside your monthly limit" : ""}</small></span><input type="checkbox" role="switch" checked={plan.automatic} onChange={(e) => allow(true, e.target.checked)} /></label>
        </>
      ) : (
        <div className="g-actions"><button type="button" className="g-button main" onClick={() => allow(true)}>Allow for this project</button><span className="dim">Allowing does not send anything yet.</span></div>
      )}
    </>
  );
}

function Local({ documentId }: Props) {
  const convex = useConvex();
  const model = useLocalModel((s) => s.model);
  const reading = useLocalReading();
  const plan = useQuery(api.reader.plan, { documentId, depth: "quick" });
  return (
    <>
      <dl className="fields">
        <div><dt>Read by</dt><dd>{model}, on this computer. Your scenes are not sent to any AI service.</dd></div>
        <div><dt>New scenes</dt><dd>{plan ? plan.waiting || "None. Every scene has been read." : "Checking…"}</dd></div>
      </dl>
      {reading.error ? <p className="g-note bad" role="alert">{reading.error}</p> : null}
      {reading.documentId ? <p className="g-note" role="status">Reading… {reading.left ? `${plural(reading.left, "scene")} to go.` : ""} Keep GreenLit open. You can close this box and keep writing. <button type="button" className="g-button small" onClick={stopLocalReading}>Stop</button></p>
        : <div className="g-actions"><button type="button" className="g-button main" disabled={!plan?.waiting} onClick={() => void readLocally(convex, documentId)}>{plan?.waiting ? `Read ${plural(plan.waiting, "scene")}` : "Nothing new to read"}</button></div>}
    </>
  );
}
