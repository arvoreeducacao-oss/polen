import { AppWindowIcon, ArrowCircleUpIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useParams } from "react-router";
import { AppPermission, type AppGrantState, type AppHostSupport, type InstalledApp } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { withdrawOnLeave } from "../../lib/withdraw-on-leave.ts";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { appsApi, rememberApp, useAppPreviewUrl, useAppsChanged, useInstalledApp } from "./api.ts";
import { permissionLabel } from "./app-parts.tsx";
import { ApprovalSheet, PermissionSheet } from "./app-sheets.tsx";
import { answerBridgeCall, parseBridgeCall, permissionsToAsk, type BridgeHost } from "./bridge.ts";
import { SheetQueue } from "./sheet-queue.ts";
import { artifactSharedStorage } from "../drive/artifact-storage.ts";
import "./apps.css";

function WindowSkeleton() {
  const { t } = useI18n();
  return (
    <div className="app-window" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      <div className="app-window-skeleton" aria-hidden="true">
        <div className="app-window-skeleton-row">
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-block" />
        </div>
        <span className="skeleton" style={{ width: "100%" }} />
        <span className="skeleton" style={{ width: "92%" }} />
        <span className="skeleton" style={{ width: "86%" }} />
        <span className="skeleton" style={{ width: "64%" }} />
      </div>
    </div>
  );
}

function UpdateBanner({
  app,
  asks,
  onLater,
  onReview,
}: {
  app: InstalledApp;
  asks: AppPermission[];
  onLater: () => void;
  onReview: () => void;
}) {
  const { t } = useI18n();
  const list = asks.map((permission) => permissionLabel(permission, app, t)).join(", ");
  return (
    <div className="app-update" role="status" data-el="update-banner">
      <ArrowCircleUpIcon size={18} className="accent" aria-hidden="true" />
      <div className="app-update-text">
        {t("apps.update.title", { version: app.version, list })}
        <span>{t("apps.update.help")}</span>
      </div>
      <button type="button" className="btn g sm" onClick={onLater} data-el="later">
        {t("apps.update.later")}
      </button>
      <button type="button" className="btn p sm" onClick={onReview} data-el="review-update">
        {t("apps.update.review")}
      </button>
    </div>
  );
}

function AppStage({ app, host }: { app: InstalledApp; host: AppHostSupport | null }) {
  const client = useQueryClient();
  const theme = useAppliedThemeName();
  const preview = useAppPreviewUrl(app.id, app.version, theme);
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ app, host });
  latest.current = { app, host };
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const queue = useMemo(() => new SheetQueue(refresh), []);
  const [openedAt] = useState(app.version);
  const [laterVersion, setLaterVersion] = useState<number | null>(null);

  const toAsk = permissionsToAsk(app, host);
  const toAskKey = toAsk.join(",");

  useEffect(() => {
    if (app.version !== openedAt || toAskKey === "") return;
    for (const permission of AppPermission.array().parse(toAskKey.split(","))) queue.queuePermission(permission);
  }, [app.version, toAskKey, openedAt, queue]);

  useEffect(() => {
    let closed = false;
    const keep = (next: InstalledApp) => {
      rememberApp(client, next);
      return next;
    };
    const withdraw = (approvalId: string) => appsApi.withdrawApproval(app.id, approvalId);
    const bridge: BridgeHost = {
      app: () => latest.current.app,
      host: () => latest.current.host,
      askPermission: (permission) => queue.askPermission(permission),
      notify: (body) => appsApi.notify(app.id, body),
      setMenuBar: (title) => appsApi.setMenuBar(app.id, title),
      setShortcut: async (accelerator) => keep(await appsApi.setShortcut(app.id, accelerator)),
      setAlwaysOnTop: (on) => appsApi.setAlwaysOnTop(app.id, on),
      readData: (key) => appsApi.readData(app.id, key),
      writeData: (key, value) => appsApi.writeData(app.id, key, value),
      removeData: (key) => appsApi.removeData(app.id, key),
      shared: artifactSharedStorage(app.artifactId),
      callConnector: (body) => appsApi.callConnector(app.id, body),
      settleApproval: (approval, connector) =>
        closed ? Promise.reject(new Error("app_closed")) : queue.askApproval(approval, connector),
      withdrawApproval: withdraw,
    };
    const listen = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      if (!source || event.source !== source) return;
      const parsed = parseBridgeCall(event.data);
      if (!parsed) return;
      void answerBridgeCall(bridge, parsed).then((result) => source.postMessage(result, "*"));
    };
    const leave = withdrawOnLeave({ target: window, pending: () => queue.approvalIds(), withdraw });
    window.addEventListener("message", listen);
    return () => {
      closed = true;
      window.removeEventListener("message", listen);
      leave();
    };
  }, [app.id, app.artifactId, client, queue]);

  const decidePermission = async (permission: AppPermission, state: AppGrantState) => {
    rememberApp(client, await appsApi.decide(app.id, permission, state));
    queue.finishPermission(state);
  };

  const review = () => {
    for (const permission of toAsk) queue.queuePermission(permission);
  };

  const sheet = queue.current();
  const showBanner = toAsk.length > 0 && app.version !== openedAt && laterVersion !== app.version && sheet === null;

  return (
    <div className="app-window">
      {showBanner ? (
        <UpdateBanner app={app} asks={toAsk} onLater={() => setLaterVersion(app.version)} onReview={review} />
      ) : null}
      <div className="app-stage">
        {preview.isLoading ? (
          <WindowSkeleton />
        ) : preview.error || !preview.data ? (
          <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
        ) : (
          <iframe
            ref={frame}
            key={preview.data}
            className="app-frame"
            title={app.name}
            src={preview.data}
            sandbox="allow-scripts allow-forms allow-modals"
            referrerPolicy="no-referrer"
            inert={sheet !== null}
          />
        )}
        {sheet?.kind === "permission" ? (
          <PermissionSheet
            key={sheet.permission}
            app={app}
            permission={sheet.permission}
            step={queue.permissionStep()}
            onDecide={(state) => decidePermission(sheet.permission, state)}
          />
        ) : null}
        {sheet?.kind === "approval" ? (
          <ApprovalSheet
            key={sheet.approval.id}
            app={app}
            approval={sheet.approval}
            connector={sheet.connector}
            onDecide={async (decision) => {
              await appsApi.decideApproval(sheet.approval.id, decision);
              queue.finishApproval(decision === "deny" ? "deny" : "allow");
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export function AppWindowScreen() {
  const { t } = useI18n();
  const { appId } = useParams();
  const app = useInstalledApp(appId ?? null);
  const name = app.data?.app.name ?? null;
  useAppsChanged(Boolean(appId));

  useEffect(() => {
    document.title = name ?? brand.name;
  }, [name]);

  if (!appId || (app.error instanceof ApiError && app.error.status === 404)) {
    return (
      <div className="app-window">
        <EmptyState icon={<AppWindowIcon size={26} />} title={t("apps.window.missing")}>
          <p className="sub2">{t("apps.window.missingHelp")}</p>
        </EmptyState>
      </div>
    );
  }
  if (app.isLoading) return <WindowSkeleton />;
  if (app.error || !app.data) {
    return (
      <div className="app-window">
        <ErrorState error={app.error} onRetry={() => void app.refetch()} />
      </div>
    );
  }
  return <AppStage app={app.data.app} host={app.data.host} />;
}
