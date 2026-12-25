import { Outlet, useNavigate } from "@tanstack/react-router";
import { useQuery } from "convex/react";
import { useEffect } from "react";
import { api } from "../../convex/_generated/api";
import { Palette } from "./Palette";
import { PreferenceSync } from "./PreferenceSync";
import { setPreference, THEMES, usePreferences } from "./preferences";
import { Toasts, openPalette, useDestinations } from "./ui";
import "./fonts.css";
import "./theme.css";
import "./page.css";
import "../writing/writer.css";

/** Theme, messages, and "Go to" around every script-first screen. */
export function WorkspaceShell() {
  const { theme, mode, density, motion } = usePreferences((s) => s.values);
  useEffect(() => {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = theme;
      root.dataset.mode = mode === "system" ? (dark.matches ? "dark" : "light") : mode;
      root.dataset.density = density;
      root.dataset.motion = motion ? "on" : "off";
    };
    apply();
    dark.addEventListener("change", apply);
    return () => {
      dark.removeEventListener("change", apply);
      for (const key of ["theme", "mode", "density", "motion"]) delete root.dataset[key];
    };
  }, [theme, mode, density, motion]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || (e.key !== "k" && e.key !== "j") || e.defaultPrevented) return;
      e.preventDefault();
      openPalette();
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  }, []);
  return (
    <div className="gl">
      <PreferenceSync />
      <GlobalDestinations />
      <Outlet />
      <Palette />
      <Toasts />
    </div>
  );
}

function GlobalDestinations() {
  const navigate = useNavigate();
  const projects = useQuery(api.workspace.home);
  useDestinations("global", () => [
    ...(projects ?? []).map((p) => ({ id: p._id, group: "Projects", label: p.title, run: () => void navigate({ to: "/p/$projectId", params: { projectId: p._id } }) })),
    { id: "home", group: "Workspace", label: "All projects", run: () => void navigate({ to: "/" }) },
    { id: "settings", group: "Workspace", label: "Settings", run: () => void navigate({ to: "/settings" }) },
    ...Object.entries(THEMES).map(([id, name]) => ({ id: `theme-${id}`, group: "Workspace", label: `Theme: ${name}`, run: () => setPreference({ theme: id as keyof typeof THEMES }) })),
    ...(["light", "dark", "system"] as const).map((m) => ({
      id: `mode-${m}`, group: "Workspace", label: m === "system" ? "Match this device’s light or dark" : `${m === "light" ? "Light" : "Dark"} colors`, run: () => setPreference({ mode: m }),
    })),
  ]);
  return null;
}
