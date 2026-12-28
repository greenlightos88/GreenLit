/** Which AI service reads scenes, with whose key, and how much it may cost. */
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import { message } from "@/writing/sync";
import { localModels, setLocalModel, useLocalModel } from "./localModel";
import { attempt, money, plural, say } from "./ui";

type Account = FunctionReturnType<typeof api.aiAccount.get>;
type Service = Account["services"][number];
const price = (m: Service["models"][number]) => `${m.name} ($${m.input} in, $${m.output} out per million tokens)`;

export function AiSettings() {
  const account = useQuery(api.aiAccount.get, {});
  const local = useLocalModel((s) => s.on);
  const set = useMutation(api.aiAccount.set);
  if (!account) return <p className="dim" role="status">Checking…</p>;
  const service = account.services.find((s) => s.id === account.provider);
  const use = async (provider: string | null) => {
    if (await attempt(set({ provider }).then(() => true))) setLocalModel({ on: false });
  };
  return (
    <>
      <p className="dim">Optional. Writing, the outline, facts, and the pitch all work without it. A model can suggest things that fixed rules cannot see, such as what a person wants or hides. You use your own account with a service, or a model on this computer. GreenLit adds no charge.</p>
      <div className="set-row"><span>Read with AI<small>{local ? "On, with the model on this computer" : account.usable ? `On, with ${service?.name ?? "the model chosen below"}` : "Off"}</small></span>
        {local || account.provider ? <button type="button" className="g-button" onClick={() => void use(null)}>Turn off</button> : null}
      </div>
      {account.others.map((o) => (
        <div className="set-row" key={o.id}><span>{o.name}<small>{o.dataNote} {o.costNote}</small></span>
          {!local && account.provider === o.id ? <b className="dim">In use</b> : <button type="button" className="g-button" onClick={() => void use(o.id)}>Use this</button>}
        </div>
      ))}
      {account.canKeepKeys ? null : <p className="dim">This server is not set up to keep keys, so you cannot add one here.</p>}
      {account.services.map((s) => <ServiceRow key={s.id} service={s} canKeepKeys={account.canKeepKeys} inUse={!local && account.provider === s.id} onUse={() => void use(s.id)} />)}
      <OnThisComputer />
      {service ? (
        <>
          {([["quickModel", "Model for ordinary readings", account.quickModel ?? service.quick], ["deepModel", "Model for closer readings", account.deepModel ?? service.deep]] as const).map(([field, title, value]) => (
            <label className="set-row" key={field}><span>{title}</span>
              <select className="set-field" value={value} onChange={(e) => void attempt(set({ [field]: e.target.value }))}>{service.models.map((m) => <option key={m.id} value={m.id}>{price(m)}</option>)}</select>
            </label>
          ))}
          <label className="set-row"><span>Monthly limit<small>A reading that could go over this is not sent. Amounts are worked out here from the service’s prices. Your bill from the service is what counts.</small></span>
            <span className="set-money">$<input
              className="set-field" type="number" min="0" max="200" step="0.5" inputMode="decimal" key={account.limitMicros} defaultValue={account.limitMicros / 1e6}
              onBlur={(e) => { const next = Math.round(Number(e.target.value) * 1e6); if (next !== account.limitMicros) void attempt(set({ limitMicros: next }).then(() => say(`Monthly limit is ${money(next)}.`))); }}
            /></span>
          </label>
        </>
      ) : null}
      {account.month.runs ? (
        <div className="set-row"><span>Used this month<small>{plural(account.month.runs, "request")}{account.month.retries ? `, ${account.month.retries} repeated` : ""}. {(account.month.input + account.month.cacheRead).toLocaleString()} tokens read, {account.month.output.toLocaleString()} written.
          {account.month.projects.length > 1 ? ` ${account.month.projects.map((p) => `${p.title}: ${money(p.micros)}`).join(". ")}.` : ""}</small></span>
          <b>{money(account.month.micros)}</b>
        </div>
      ) : null}
    </>
  );
}

function ServiceRow({ service: s, canKeepKeys, inUse, onUse }: { service: Service; canKeepKeys: boolean; inUse: boolean; onUse: () => void }) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const save = useAction(api.keys.save);
  const remove = useMutation(api.aiAccount.removeKey);
  const status = s.key ? `Your key ends in ${s.key.hint}${s.key.state === "refused" ? ". The service no longer accepts it." : s.key.state === "unchecked" ? ". It has not been checked yet." : "."}` : "";
  return (
    <div className="set-service">
      <div className="set-row">
        <span>{s.name}<small data-bad={s.key?.state === "refused" || undefined}>{status} {s.dataNote} {s.costNote}</small></span>
        {inUse ? <b className="dim">In use</b> : s.key ? <button type="button" className="g-button" onClick={onUse}>Use this</button> : null}
        {s.key ? <button type="button" className="g-button quiet" onClick={() => void attempt(remove({ provider: s.id }).then(() => say(`Your ${s.name} key was deleted here. To end it for good, also delete it at ${s.name}.`)))}>Delete key</button> : null}
        {canKeepKeys && !adding ? <button type="button" className={s.key ? "g-button quiet" : "g-button"} onClick={() => setAdding(true)}>{s.key ? "Replace" : "Add key"}</button> : null}
      </div>
      {adding ? (
        <form
          className="set-key" onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const data = new FormData(form);
            setBusy(true);
            setProblem("");
            save({ provider: s.id, key: String(data.get("key")), ...(s.accountLabel ? { account: String(data.get("account")) } : {}) })
              .then(({ checked }) => { form.reset(); setAdding(false); say(checked ? `${s.name} accepted your key.` : `Your key was saved, but ${s.name} could not be reached to check it.`); }, (error: unknown) => setProblem(message(error)))
              .finally(() => setBusy(false));
          }}
        >
          {s.accountLabel ? <label className="g-field"><span>{s.accountLabel}</span><input name="account" required autoComplete="off" spellCheck={false} /></label> : null}
          <label className="g-field"><span>{s.name} API key</span><input name="key" type="password" required autoComplete="off" spellCheck={false} data-1p-ignore /></label>
          <p className="dim">Make a key for GreenLit alone at <a href={s.keyPage} target="_blank" rel="noreferrer">{new URL(s.keyPage).host}</a>, and set a spending limit there too. It is encrypted on the server and never shown again.</p>
          {problem ? <p className="g-note bad" role="alert">{problem}</p> : null}
          <div className="g-actions">
            <button type="submit" className="g-button main" disabled={busy}>{busy ? "Checking…" : "Check and save"}</button>
            <button type="button" className="g-button quiet" onClick={() => { setAdding(false); setProblem(""); }}>Cancel</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function OnThisComputer() {
  const { on, url, model } = useLocalModel();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(url);
  const [models, setModels] = useState<string[] | null>(null);
  const [problem, setProblem] = useState("");
  const look = async () => {
    setProblem("");
    setModels(null);
    try {
      const found = await localModels(address);
      setModels(found);
      setLocalModel({ url: address, model: found.includes(model) ? model : found[0]! });
    } catch (error) {
      setProblem(message(error));
    }
  };
  return (
    <div className="set-service">
      <div className="set-row">
        <span>A model on this computer<small>{on ? `${model}. ` : ""}Free and private: scenes go from this page to a program such as Ollama, and nowhere else. Small models miss a lot and make more mistakes, and a script can take a long time.</small></span>
        {on ? <b className="dim">In use</b> : null}
        {open ? null : <button type="button" className={on ? "g-button quiet" : "g-button"} onClick={() => { setOpen(true); void look(); }}>{on ? "Change" : "Set up"}</button>}
      </div>
      {open ? (
        <div className="set-key">
          <label className="g-field"><span>Address</span><input value={address} spellCheck={false} autoComplete="off" onChange={(e) => setAddress(e.target.value)} /></label>
          {models ? <label className="g-field"><span>Model</span><select value={model} onChange={(e) => setLocalModel({ model: e.target.value })}>{models.map((m) => <option key={m}>{m}</option>)}</select></label> : null}
          {problem ? <div className="g-note bad" role="alert"><span>{problem} For Ollama, start it with <code>OLLAMA_ORIGINS={location.origin}</code> and <code>OLLAMA_CONTEXT_LENGTH=16384</code>. Some browsers, such as Safari, do not let a secure page do this.</span></div> : null}
          <div className="g-actions">
            {models ? <button type="button" className="g-button main" onClick={() => { setLocalModel({ on: true }); setOpen(false); }}>Use this</button> : null}
            <button type="button" className="g-button" onClick={() => void look()}>Look again</button>
            <button type="button" className="g-button quiet" onClick={() => setOpen(false)}>Close</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
