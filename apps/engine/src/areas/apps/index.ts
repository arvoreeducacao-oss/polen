import { Hono } from "hono";
import { AppHostSupport, type InstalledApp } from "@polen/shared";
import type { AreaContext, AreaModule } from "../context.ts";
import { ArtifactDataStore } from "../work/artifacts/data.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { PreviewSigner } from "../work/artifacts/preview-token.ts";
import type { ConnectorAccess } from "../personalize/connectors/app-access.ts";
import { AppConnectorCalls } from "./connector-calls.ts";
import { AppEvents, type AppEventListener } from "./events.ts";
import { AppRepository, type AppShortcutApplier } from "./repository.ts";
import { RequestDesktop } from "./request-desktop.ts";
import { appPreviewRoutes, appRoutes } from "./routes.ts";

export type AppsModule = AreaModule & {
  onEvent: (listener: AppEventListener) => () => void;
  list: () => Promise<InstalledApp[]>;
  get: (id: string) => Promise<InstalledApp | null>;
  setShortcutApplier: (applier: AppShortcutApplier | null) => void;
  setHost: (support: AppHostSupport | null) => void;
};

export function registerApps(context: AreaContext, options: { connectors: ConnectorAccess | null }): AppsModule {
  const apps = new AppRepository(context.db, new ArtifactRepository(context.db));
  const data = new ArtifactDataStore(context.db);
  const desktop = new RequestDesktop();
  const events = new AppEvents(() => desktop.current()?.desktop ?? null);
  const signer = new PreviewSigner();
  const connectorCalls = new AppConnectorCalls({ access: options.connectors, approvals: context.approvals, apps });
  const host: { support: AppHostSupport | null } = { support: null };
  const routes = new Hono();
  routes.use("*", desktop.middleware());
  routes.route(
    "/",
    appRoutes({ apps, data, events, signer, connectorCalls, host: () => desktop.current()?.support ?? host.support }),
  );
  return {
    routes: [
      { path: "/apps", app: routes },
      { path: "/api/app-preview", app: appPreviewRoutes({ apps, signer }), public: true },
    ],
    contributors: [],
    onEvent: (listener) => events.on(listener),
    list: () => apps.list(),
    get: async (id) => (await apps.get(id))?.app ?? null,
    setShortcutApplier: (applier) => apps.setShortcutApplier(applier),
    setHost: (support) => {
      host.support = support ? AppHostSupport.parse(support) : null;
      events.emit({ type: "apps.changed" });
    },
  };
}
