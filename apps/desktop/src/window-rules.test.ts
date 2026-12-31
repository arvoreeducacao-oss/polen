import { describe, expect, it } from "vitest";
import {
  afterLinkPath,
  appHostUrlPatterns,
  carriesAppHost,
  companyOutOfReach,
  followsCompanyApps,
  isAppUrl,
  isUnreachableRetry,
  newWindowOpensInBrowser,
  pagePermissionAllowed,
  startPath,
  unreachablePath,
} from "./window-rules.ts";

const local = "http://127.0.0.1:51234";
const company = "https://polen.northwind.example.com";

describe("the desktop window's rules", () => {
  it("opens the company's computer when the Mac is linked, and this Mac's own engine when it is not", () => {
    expect(startPath(company, "desktop-mac")).toBe("/window/open?shell=desktop-mac");
    expect(startPath(null, "desktop-mac")).toBe("/?shell=desktop-mac");
    expect(unreachablePath("desktop-mac")).toBe("/unreachable?shell=desktop-mac");
  });

  it("offers to turn the Mac on right after the link, and goes straight to the company once it is on or decided", () => {
    const shell = "desktop-mac";
    expect(afterLinkPath({ before: null, after: company, executorOn: false, shell })).toBe(
      "/this-mac/start?shell=desktop-mac",
    );
    expect(afterLinkPath({ before: null, after: company, executorOn: true, shell })).toBe(
      "/window/open?shell=desktop-mac",
    );
    expect(afterLinkPath({ before: company, after: null, executorOn: false, shell })).toBe("/?shell=desktop-mac");
  });

  it("keeps only the Mac's engine and the company's address inside the window", () => {
    expect(isAppUrl(`${local}/settings`, [local, company])).toBe(true);
    expect(isAppUrl(`${company}/c/conv_1`, [local, company])).toBe(true);
    expect(isAppUrl(`${company}/c/conv_1`, [local, null])).toBe(false);
    expect(isAppUrl("https://polen.northwind.example.com.evil.example/", [local, company])).toBe(false);
    expect(isAppUrl("file:///etc/hosts", [local, company])).toBe(false);
    expect(isAppUrl("not a url", [local, company])).toBe(false);
  });

  it("opens other sites and the company's installer in the browser, and keeps the rest of the app inside", () => {
    const opens = (url: string, companyOrigin: string | null = company) =>
      newWindowOpensInBrowser(url, { origins: [local, companyOrigin], companyOrigin });
    expect(opens("https://docs.example.org/guide")).toBe(true);
    expect(opens(`${company}/gateway/desktop/download/polen-win-x64.exe`)).toBe(true);
    expect(opens(`${company}/c/conv_1`)).toBe(false);
    expect(opens(`${local}/gateway/desktop/download/polen-win-x64.exe`)).toBe(false);
    expect(opens(`${local}/settings`, null)).toBe(false);
    expect(opens("file:///etc/hosts")).toBe(false);
    expect(opens("polen://app/app_queue")).toBe(false);
  });

  it("shows the unreachable page only when the company's own page fails to load from the network", () => {
    expect(companyOutOfReach({ companyOrigin: company, url: `${company}/`, errorCode: -105, mainFrame: true })).toBe(
      true,
    );
    expect(companyOutOfReach({ companyOrigin: company, url: `${company}/`, errorCode: -3, mainFrame: true })).toBe(
      false,
    );
    expect(companyOutOfReach({ companyOrigin: company, url: `${company}/`, errorCode: -105, mainFrame: false })).toBe(
      false,
    );
    expect(companyOutOfReach({ companyOrigin: company, url: `${local}/`, errorCode: -105, mainFrame: true })).toBe(
      false,
    );
    expect(companyOutOfReach({ companyOrigin: null, url: `${company}/`, errorCode: -105, mainFrame: true })).toBe(
      false,
    );
  });

  it("lets an installed app's window send notifications from this Mac's engine, and nothing else", () => {
    const origins = [local, null];
    const appWindow = `${local}/apps/app_fila?shell=desktop-mac`;
    const allowed = (permission: string, pageUrl: string) => pagePermissionAllowed({ permission, pageUrl, origins });
    expect(allowed("notifications", appWindow)).toBe(true);
    expect(allowed("clipboard-sanitized-write", appWindow)).toBe(true);
    expect(allowed("geolocation", appWindow)).toBe(false);
    expect(allowed("notifications", "https://tracker.example/")).toBe(false);
  });

  it("tells only the company's app routes what this computer can do", () => {
    expect(carriesAppHost(`${company}/api/apps`, company)).toBe(true);
    expect(carriesAppHost(`${company}/api/apps/app_queue/menu-bar`, company)).toBe(true);
    expect(carriesAppHost(`${company}/api/apps/events?since=1`, company)).toBe(true);
    expect(carriesAppHost(`${company}/api/approvals`, company)).toBe(false);
    expect(carriesAppHost(`${company}/api/appsettings`, company)).toBe(false);
    expect(carriesAppHost(`${local}/api/apps`, company)).toBe(false);
    expect(carriesAppHost("https://polen.northwind.example.com.evil.example/api/apps", company)).toBe(false);
    expect(carriesAppHost(`${company}/api/apps`, null)).toBe(false);
    expect(appHostUrlPatterns(company)).toEqual([`${company}/api/apps*`]);
    expect(appHostUrlPatterns("http://localhost:8080")).toEqual(["http://localhost:8080/api/apps*"]);
  });

  it("sends the retry on an app window's unreachable page back to the app", () => {
    const places = { localOrigin: local, companyOrigin: company };
    expect(isUnreachableRetry(`${local}/window/open?shell=desktop-mac`, places)).toBe(true);
    expect(isUnreachableRetry(`${local}/unreachable?shell=desktop-mac`, places)).toBe(false);
    expect(isUnreachableRetry(`${company}/window/open`, places)).toBe(false);
    expect(isUnreachableRetry(`${local}/window/open`, { localOrigin: local, companyOrigin: null })).toBe(false);
  });

  it("follows the company's apps only while one of its windows is open", () => {
    expect(followsCompanyApps({ companyOrigin: company, mainWindowOpen: true, appWindowsOpen: 0 })).toBe(true);
    expect(followsCompanyApps({ companyOrigin: company, mainWindowOpen: false, appWindowsOpen: 1 })).toBe(true);
    expect(followsCompanyApps({ companyOrigin: company, mainWindowOpen: false, appWindowsOpen: 0 })).toBe(false);
    expect(followsCompanyApps({ companyOrigin: null, mainWindowOpen: true, appWindowsOpen: 2 })).toBe(false);
  });
});
