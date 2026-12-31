import { describe, expect, it } from "vitest";
import { appIdFromLink, appLink, appLinkFromArgv, appLinkScheme, thisComputerPathsFromLink } from "./app-links.ts";

describe("links that open an installed app", () => {
  it("uses the brand's plain identifier as the scheme", () => {
    expect(appLinkScheme).toMatch(/^[a-z][a-z0-9+.-]*$/);
    expect(appLink("app_fila")).toBe(`${appLinkScheme}://apps/app_fila`);
  });

  it("reads the app id from the link the shortcut opens", () => {
    expect(appIdFromLink(appLink("app_fila"))).toBe("app_fila");
    expect(appIdFromLink(`${appLinkScheme}://apps/app_fila/`)).toBe("app_fila");
  });

  it("ignores anything that is not exactly one app", () => {
    expect(appIdFromLink(`${appLinkScheme}://apps/`)).toBeNull();
    expect(appIdFromLink(`${appLinkScheme}://apps/app_fila/settings`)).toBeNull();
    expect(appIdFromLink(`${appLinkScheme}://apps/..%2Fsettings`)).toBeNull();
    expect(appIdFromLink(`${appLinkScheme}://apps/app%20fila`)).toBeNull();
    expect(appIdFromLink(`${appLinkScheme}://conversations/conv_1`)).toBeNull();
    expect(appIdFromLink("https://apps/app_fila")).toBeNull();
    expect(appIdFromLink("not a link")).toBeNull();
  });

  it("finds the link among the arguments of a second launch", () => {
    expect(appLinkFromArgv(["/Applications/App", "--flag", appLink("app_fila")])).toBe(appLink("app_fila"));
    expect(appLinkFromArgv(["/Applications/App", "--flag"])).toBeNull();
  });
});

describe("links that open this computer's own settings", () => {
  it("opens this computer's page or its browser page, and nothing else", () => {
    expect(thisComputerPathsFromLink(`${appLinkScheme}://this-computer`)).toEqual({
      ownWindow: "/settings/this-mac",
      mainWindow: "/this-computer/settings",
    });
    expect(thisComputerPathsFromLink(`${appLinkScheme}://this-computer/`)).toEqual({
      ownWindow: "/settings/this-mac",
      mainWindow: "/this-computer/settings",
    });
    expect(thisComputerPathsFromLink(`${appLinkScheme}://this-computer/browser`)).toEqual({
      ownWindow: "/settings/browser",
      mainWindow: "/this-computer/settings/browser",
    });
    expect(thisComputerPathsFromLink(`${appLinkScheme}://this-computer/ai`)).toBeNull();
    expect(thisComputerPathsFromLink(`${appLinkScheme}://this-computer/..%2Fai`)).toBeNull();
    expect(thisComputerPathsFromLink(appLink("app_fila"))).toBeNull();
    expect(thisComputerPathsFromLink("https://this-computer/")).toBeNull();
  });
});
