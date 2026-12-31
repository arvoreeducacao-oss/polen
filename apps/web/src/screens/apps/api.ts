import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { z } from "zod";
import {
  AppConnectorCallResult,
  AppConnectorRule,
  ArtifactDataEntry,
  AppDetail,
  AppEvent,
  AppList,
  AppManifest,
  Approval,
  InstalledApp,
  type AppConnectorCallBody,
  type AppGrantState,
  type AppPermission,
  type ArtifactDataValue,
  type ArtifactPreviewTheme,
  type InstallAppBody,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { request } from "../../lib/api.ts";

export type AppApprovalDecision = "allow_once" | "allow_always" | "deny";

export type AppsApi = {
  list: () => Promise<AppList>;
  get: (id: string) => Promise<AppDetail>;
  manifest: (artifactId: string) => Promise<AppManifest>;
  connectorRules: (id: string) => Promise<AppConnectorRule[]>;
  removeConnectorRule: (id: string, rule: Pick<AppConnectorRule, "connectorId" | "tool">) => Promise<void>;
  previewUrl: (id: string, theme: ArtifactPreviewTheme) => Promise<string>;
  install: (body: InstallAppBody) => Promise<InstalledApp>;
  uninstall: (id: string) => Promise<void>;
  decide: (id: string, permission: AppPermission, state: AppGrantState) => Promise<InstalledApp>;
  notify: (id: string, body: { title: string; body: string }) => Promise<void>;
  setMenuBar: (id: string, title: string | null) => Promise<void>;
  setShortcut: (id: string, accelerator: string | null) => Promise<InstalledApp>;
  setAlwaysOnTop: (id: string, on: boolean) => Promise<void>;
  readData: (id: string, key: string) => Promise<ArtifactDataValue>;
  writeData: (id: string, key: string, value: ArtifactDataValue) => Promise<void>;
  removeData: (id: string, key: string) => Promise<void>;
  callConnector: (id: string, body: AppConnectorCallBody) => Promise<AppConnectorCallResult>;
  decideApproval: (approvalId: string, decision: AppApprovalDecision) => Promise<void>;
  withdrawApproval: (id: string, approvalId: string) => Promise<boolean>;
};

const json = (body: unknown) => JSON.stringify(body);
const appPath = (id: string, rest = "") => `/api/apps/${encodeURIComponent(id)}${rest}`;
const dataPath = (id: string, key: string) => appPath(id, `/data/${encodeURIComponent(key)}`);
const AppEnvelope = z.object({ app: InstalledApp });
const WithdrawnEnvelope = z.object({ withdrawn: z.boolean() });

export const appsApi: AppsApi = {
  list: async () => AppList.parse(await request("/api/apps")),
  get: async (id) => AppDetail.parse(await request(appPath(id))),
  manifest: async (artifactId) =>
    AppManifest.parse(await request(`/api/apps/manifest?${new URLSearchParams({ artifactId }).toString()}`)),
  connectorRules: async (id) =>
    z.object({ rules: z.array(AppConnectorRule) }).parse(await request(appPath(id, "/connector-rules"))).rules,
  removeConnectorRule: async (id, rule) => {
    const path = `/connector-rules/${encodeURIComponent(rule.connectorId)}/${encodeURIComponent(rule.tool)}`;
    await request(appPath(id, path), { method: "DELETE" });
  },
  previewUrl: async (id, theme) =>
    z.object({ url: z.string().min(1) }).parse(await request(appPath(id, `/preview-url?theme=${theme}`))).url,
  install: async (body) => AppEnvelope.parse(await request("/api/apps", { method: "POST", body: json(body) })).app,
  uninstall: async (id) => {
    await request(appPath(id), { method: "DELETE" });
  },
  decide: async (id, permission, state) =>
    AppEnvelope.parse(await request(appPath(id, "/grants"), { method: "PUT", body: json({ permission, state }) })).app,
  notify: async (id, body) => {
    await request(appPath(id, "/notify"), { method: "POST", body: json(body) });
  },
  setMenuBar: async (id, title) => {
    await request(appPath(id, "/menu-bar"), { method: "POST", body: json({ title }) });
  },
  setShortcut: async (id, accelerator) =>
    AppEnvelope.parse(await request(appPath(id, "/shortcut"), { method: "PUT", body: json({ accelerator }) })).app,
  setAlwaysOnTop: async (id, on) => {
    await request(appPath(id, "/always-on-top"), { method: "POST", body: json({ on }) });
  },
  readData: async (id, key) => ArtifactDataEntry.parse(await request(dataPath(id, key))).value,
  writeData: async (id, key, value) => {
    await request(dataPath(id, key), { method: "PUT", body: json({ value }) });
  },
  removeData: async (id, key) => {
    await request(dataPath(id, key), { method: "DELETE" });
  },
  callConnector: async (id, body) =>
    AppConnectorCallResult.parse(await request(appPath(id, "/connector-call"), { method: "POST", body: json(body) })),
  decideApproval: async (approvalId, decision) => {
    z.object({ approval: Approval }).parse(
      await request(`/api/approvals/${encodeURIComponent(approvalId)}`, { method: "POST", body: json({ decision }) }),
    );
  },
  withdrawApproval: async (id, approvalId) =>
    WithdrawnEnvelope.parse(
      await request(appPath(id, `/approvals/${encodeURIComponent(approvalId)}/withdraw`), {
        method: "POST",
        keepalive: true,
      }),
    ).withdrawn,
};

export function appLink(id: string): string {
  return `${brand.slug}://apps/${encodeURIComponent(id)}`;
}

export const appKeys = {
  all: ["apps"] as const,
  list: ["apps", "list"] as const,
  detail: (id: string) => ["apps", "detail", id] as const,
  rules: (id: string) => ["apps", "rules", id] as const,
  manifest: (artifactId: string) => ["apps", "manifest", artifactId] as const,
  preview: (id: string, version: number, theme: ArtifactPreviewTheme) =>
    ["apps", "preview", id, version, theme] as const,
};

export function rememberApp(client: QueryClient, app: InstalledApp): void {
  client.setQueryData<AppDetail>(appKeys.detail(app.id), (current) => ({ app, host: current?.host ?? null }));
  client.setQueryData<AppList>(appKeys.list, (current) =>
    current ? { ...current, apps: current.apps.map((item) => (item.id === app.id ? app : item)) } : current,
  );
}

export function forgetApp(client: QueryClient, id: string): void {
  client.setQueryData<AppList>(appKeys.list, (current) =>
    current ? { ...current, apps: current.apps.filter((item) => item.id !== id) } : current,
  );
}

export function useInstalledApps(enabled = true) {
  return useQuery({ queryKey: appKeys.list, queryFn: appsApi.list, enabled });
}

export const installedAppRefresh = {
  refetchOnWindowFocus: "always",
  refetchInterval: 30_000,
  refetchIntervalInBackground: false,
} as const;

export function useInstalledApp(id: string | null) {
  return useQuery({
    queryKey: appKeys.detail(id ?? "none"),
    queryFn: () => appsApi.get(id ?? ""),
    enabled: Boolean(id),
    ...installedAppRefresh,
  });
}

export function useAppPreviewUrl(id: string, version: number, theme: ArtifactPreviewTheme) {
  return useQuery({
    queryKey: appKeys.preview(id, version, theme),
    queryFn: () => appsApi.previewUrl(id, theme),
    staleTime: 30 * 60 * 1000,
  });
}

function parseEvent(data: unknown): AppEvent | null {
  if (typeof data !== "string") return null;
  try {
    const event = AppEvent.safeParse(JSON.parse(data));
    return event.success ? event.data : null;
  } catch {
    return null;
  }
}

export function useAppsChanged(enabled = true) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/apps/events");
    let connected = false;
    const refresh = () =>
      void client.invalidateQueries({
        predicate: (query) => query.queryKey[0] === appKeys.all[0] && query.queryKey[1] !== "preview",
      });
    source.addEventListener("ready", () => {
      if (connected) refresh();
      connected = true;
    });
    source.onmessage = (message) => {
      if (parseEvent(message.data)?.type === "apps.changed") refresh();
    };
    return () => source.close();
  }, [client, enabled]);
}

export function useAppManifest(artifactId: string, enabled: boolean) {
  return useQuery({
    queryKey: appKeys.manifest(artifactId),
    queryFn: () => appsApi.manifest(artifactId),
    enabled,
  });
}

export function useConnectorRules(id: string) {
  return useQuery({ queryKey: appKeys.rules(id), queryFn: () => appsApi.connectorRules(id) });
}
