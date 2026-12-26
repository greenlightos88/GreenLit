import { Link, useRouter } from "@tanstack/react-router";
import { SignOutButton, useUser } from "@clerk/react";
import type { ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { AiSettings } from "./AiSettings";
import { ConnectedApps } from "./ConnectedApps";
import { DEFAULTS, setPreference, THEMES, usePreferences } from "./preferences";
import type { Preferences } from "./preferences";
import { keyName, say } from "./ui";

type Toggle = { [K in keyof Preferences]: Preferences[K] extends boolean ? K : never }[keyof Preferences];

function Switch({ name, label, note }: { name: Toggle; label: string; note?: string }) {
  const on = usePreferences((s) => s.values[name]);
  return (
    <label className="set-row">
      <span>{label}{note ? <small>{note}</small> : null}</span>
      <input type="checkbox" role="switch" checked={on} onChange={(e) => setPreference({ [name]: e.target.checked })} />
    </label>
  );
}
function Choice<K extends "theme" | "mode" | "density">({ name, label, options }: { name: K; label: string; options: Record<string, string> }) {
  const value = usePreferences((s) => s.values[name]);
  return (
    <fieldset className="set-row">
      <legend>{label}</legend>
      <div className="set-options">
        {Object.entries(options).map(([id, text]) => (
          <label key={id}><input type="radio" name={name} checked={value === id} onChange={() => setPreference({ [name]: id })} /><span>{text}</span></label>
        ))}
      </div>
    </fieldset>
  );
}
const Section = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => <section id={id}><h2>{title}</h2>{children}</section>;

const SHORTCUTS: [string, string][] = [
  ["Go to anything", "Mod-K"], ["Go to anything, from inside the page", "Mod-J"], ["Show or hide the outline", "Mod-\\"], ["Show or hide story notes", "Mod-."],
  ["Read the finished page", "Mod-Shift-E"], ["Dim other paragraphs", "Mod-Shift-F"], ["Save a named version", "Mod-S"], ["Print or save as PDF", "Mod-P"],
  ["Find and replace", "Mod-F"], ["Next scene or heading", "Mod-Alt-ArrowDown"], ["Previous scene or heading", "Mod-Alt-ArrowUp"],
  ["Back to where you were", "Mod-["], ["Forward again", "Mod-]"], ["Change the element", "Tab"], ["Scene, action, character, dialogue", "Mod-Alt-1"], ["Bold, italic, underline", "Mod-B"],
];
const EARLIER: [string, string, string][] = [
  ["/develop", "Develop", "Turn a pasted idea into suggestions. Works with your own projects."],
  ["/overview", "Overview", "Sample project"], ["/projects", "Projects", "Sample projects"], ["/screenplay", "Screenplay", "Sample screenplay"],
  ["/compile", "Compilation", "Sample documents"], ["/delivery", "Delivery rooms", "Sample rooms. Nothing is sent."], ["/settings-sample", "Workspace settings", "Sample settings"],
];

export function SettingsPage() {
  const router = useRouter();
  const size = usePreferences((s) => s.values.textSize);
  const { user } = useUser();
  return (
    <div className="settings">
      <header className="g-top">
        <button type="button" className="g-button quiet" onClick={() => (router.history.canGoBack() ? router.history.back() : void router.navigate({ to: "/" }))}><Icon name="back" />Back</button>
      </header>
      <div className="settings-body">
        <nav aria-label="Settings sections">{[["look", "Appearance"], ["writing", "Writing"], ["ai", "AI"], ["keys", "Shortcuts"], ["account", "Account"], ["earlier", "Earlier screens"]].map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</nav>
        <main>
          <h1>Settings</h1>
          <p className="dim">Saved to your account, so they follow you to other devices.</p>
          <Section id="look" title="Appearance">
            <Choice name="theme" label="Theme" options={THEMES} />
            <Choice name="mode" label="Colors" options={{ system: "Match device", light: "Light", dark: "Dark" }} />
            <Choice name="density" label="Spacing" options={{ comfortable: "Comfortable", compact: "Compact" }} />
            <Switch name="rail" label="Show the section list beside the page" note="On wide screens" />
            <Switch name="motion" label="Animate changes" />
          </Section>
          <Section id="writing" title="Writing">
            <label className="set-row"><span>Text size</span>
              <span className="set-range"><input type="range" min="80" max="150" step="5" value={size} onChange={(e) => setPreference({ textSize: Number(e.target.value) })} /><output>{size}%</output></span>
            </label>
            <Switch name="hideWhileTyping" label="Hide the controls while typing" note="Move the mouse to bring them back" />
            <Switch name="toolbar" label="Always show formatting buttons" />
            <Switch name="typewriter" label="Keep the current line in the middle" />
            <Switch name="dimOthers" label="Dim everything but this paragraph" />
            <Switch name="numbers" label="Show scene numbers" />
            <Switch name="spellcheck" label="Check spelling" />
            <Switch name="smartQuotes" label="Curly quotes in Markdown" />
          </Section>
          <Section id="ai" title="AI"><AiSettings /><ConnectedApps /></Section>
          <Section id="keys" title="Shortcuts">
            <dl className="set-keys">{SHORTCUTS.map(([t, k]) => <div key={t}><dt>{t}</dt><dd><kbd>{keyName(k)}</kbd></dd></div>)}</dl>
          </Section>
          <Section id="account" title="Account">
            <div className="set-row"><span>{user?.fullName ?? "Signed in"}<small>{user?.primaryEmailAddress?.emailAddress}</small></span><SignOutButton><button type="button" className="g-button">Sign out</button></SignOutButton></div>
            <div className="set-row"><span>Go back to the original settings</span><button type="button" className="g-button" onClick={() => { const before = usePreferences.getState().values; setPreference(DEFAULTS); say("Settings are back to the original.", () => setPreference(before)); }}>Reset</button></div>
          </Section>
          <Section id="earlier" title="Earlier screens">
            <p className="dim">From before the script-first workspace. Your work is not on the sample screens.</p>
            <ul className="set-links">{EARLIER.map(([to, t, note]) => <li key={to}><Link to={to}>{t}</Link><small>{note}</small></li>)}</ul>
          </Section>
        </main>
      </div>
    </div>
  );
}
