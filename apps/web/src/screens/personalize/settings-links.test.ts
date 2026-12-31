import { describe, expect, it } from "vitest";
import { settingsLinksFor, settingsPageLabel, settingsPageLink } from "./settings-links.tsx";

const targets = (mode: "local" | "server" | undefined, desktop: boolean) =>
  settingsLinksFor(mode, desktop).map((link) => link.to);

describe("the settings links for this computer", () => {
  it("opens this computer's own settings from the company's Pólen inside the desktop app, on any system", () => {
    expect(targets("server", true)).toEqual(
      expect.arrayContaining(["polen://this-computer", "polen://this-computer/browser"]),
    );
  });

  it("keeps them as pages of the desktop engine itself", () => {
    expect(targets("local", true)).toEqual(expect.arrayContaining(["/settings/this-mac", "/settings/browser"]));
    expect(targets("local", true).some((to) => to.startsWith("polen://"))).toBe(false);
  });

  it("shows Your browser on the web, where the person links the browser they are in, and never this computer", () => {
    expect(targets("server", false)).toContain("/settings/browser");
    expect(targets("server", false).some((to) => to.includes("this-") || to.startsWith("polen://"))).toBe(false);
  });
});

describe("the settings page a chat button opens", () => {
  it("opens this computer's own settings from the company's Pólen inside the desktop app", () => {
    expect(settingsPageLink("this_computer", "server", true)?.to).toBe("polen://this-computer");
    expect(settingsPageLink("your_browser", "server", true)?.opensThisComputer).toBe(true);
  });

  it("opens the desktop engine's own pages and every page that exists everywhere", () => {
    expect(settingsPageLink("this_computer", "local", true)?.to).toBe("/settings/this-mac");
    expect(settingsPageLink("connectors", "server", false)?.to).toBe("/settings/connectors");
    expect(settingsPageLink("general", "server", false)?.to).toBe("/settings/general");
  });

  it("has no button for a desktop page on the web or the phone, and still names it", () => {
    expect(settingsPageLink("this_computer", "server", false)).toBeNull();
    expect(settingsPageLink("apps", "server", false)).toBeNull();
    expect(settingsPageLink("your_browser", "server", false)?.to).toBe("/settings/browser");
    expect(settingsPageLabel("this_computer")).toBe("executor.thisMac.title");
  });
});
