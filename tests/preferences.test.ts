import { expect, test } from "bun:test";
import { DEFAULTS, usePreferences } from "../src/workspace/preferences";

test("settings follow the account at once, but panels do not move on a page already open", () => {
  const { receive, set, sent } = usePreferences.getState();
  const now = () => usePreferences.getState().values;
  receive({ outline: true, theme: "signal", textSize: "large", unknown: 1 });
  expect(now()).toEqual({ ...DEFAULTS, outline: true, theme: "signal" });
  receive({ outline: false, outlineTab: "history", theme: "precision" });
  expect(now()).toMatchObject({ outline: true, outlineTab: "scenes", theme: "precision" });
  // A change still being sent is not undone by an older copy arriving.
  set({ theme: "momentum" });
  receive({ theme: "precision" });
  expect(now().theme).toBe("momentum");
  sent({ theme: "momentum" });
  receive({ theme: "studio" });
  expect(now().theme).toBe("studio");
});
