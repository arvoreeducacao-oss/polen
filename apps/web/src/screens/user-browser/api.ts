import type { UserBrowserAlwaysSite, UserBrowserStatus } from "@polen/shared";
import { request } from "../../lib/api.ts";

export const userBrowserKeys = {
  status: ["user-browser", "status"] as const,
  sites: ["user-browser", "sites"] as const,
};

export const userBrowserApi = {
  status: () => request<{ status: UserBrowserStatus }>("/api/user-browser"),
  setEnabled: (enabled: boolean) =>
    request<{ status: UserBrowserStatus }>("/api/user-browser", { method: "PUT", body: JSON.stringify({ enabled }) }),
  openExtension: () => request<{ opened: boolean; url: string }>("/api/user-browser/extension", { method: "POST" }),
  sites: () => request<{ sites: UserBrowserAlwaysSite[] }>("/api/user-browser/sites"),
  forgetSite: (site: string) =>
    request<{ sites: UserBrowserAlwaysSite[] }>("/api/user-browser/sites", {
      method: "DELETE",
      body: JSON.stringify({ site }),
    }),
  forgetAllSites: () =>
    request<{ sites: UserBrowserAlwaysSite[] }>("/api/user-browser/sites", {
      method: "DELETE",
      body: JSON.stringify({ all: true }),
    }),
};
