import { describe, expect, it } from "vitest";
import { customizeLinks, settingsLinksFor } from "../../screens/personalize/settings-links.tsx";
import { settingsGroups, settingsParent } from "./settings-places.ts";

const pagesOf = (mode: "local" | "server", desktop: boolean) =>
  settingsGroups([...customizeLinks, ...settingsLinksFor(mode, desktop)]).map((group) => group.map(({ page }) => page));

describe("the groups of the settings on the phone", () => {
  it("keeps every page the menu of the computer has", () => {
    for (const mode of ["local", "server"] as const)
      for (const desktop of [true, false]) {
        const links = [...customizeLinks, ...settingsLinksFor(mode, desktop)];
        expect(pagesOf(mode, desktop).flat().sort()).toEqual(links.map(({ page }) => page).sort());
      }
  });

  it("starts with the AI and ends with the pages only some devices have", () => {
    expect(pagesOf("server", false)).toEqual([
      ["ai", "connectors", "skills", "memory", "instructions", "secrets"],
      ["general", "devices", "data", "your_browser"],
    ]);
  });
});

describe("the way back from a page of the settings", () => {
  it("leads to the list the page is in", () => {
    expect(settingsParent("/settings/memory")).toBe("/settings");
    expect(settingsParent("/settings/company")).toBe("/settings");
    expect(settingsParent("/settings/company/people")).toBe("/settings/company");
    expect(settingsParent("/settings/company/drive/holds")).toBe("/settings/company");
    expect(settingsParent("/settings/company/audit/chats/entry_1")).toBe("/settings/company/audit");
  });
});
