import { CircleNotchIcon } from "@phosphor-icons/react";
import {
  AppsIcon,
  ArrowsInSimpleIcon,
  ArrowsOutSimpleIcon,
  HourglassMediumIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  mcpAppDefaultHeight,
  mcpAppMaxHeight,
  type McpAppDetail,
  type McpAppRef,
  type McpCallResult,
} from "@polen/shared";
import { ApiError, api } from "../../lib/api.ts";
import { rememberSentMessages } from "../../lib/conversation-stream.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { withdrawOnLeave } from "../../lib/withdraw-on-leave.ts";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { mcpAppsApi, useMcpAppDetail } from "./api.ts";
import { createMcpAppHost, type McpAppDisplayMode, type McpAppHost, type McpAppHostContext } from "./host.ts";
import "./mcp-apps.css";

const approvalPollMs = 1500;

const themeVariables: Record<string, string> = {
  "--color-background-primary": "--surface",
  "--color-background-secondary": "--bg",
  "--color-background-tertiary": "--code",
  "--color-background-inverse": "--text",
  "--color-background-danger": "--del",
  "--color-background-success": "--add",
  "--color-background-warning": "--warn-soft",
  "--color-text-primary": "--text",
  "--color-text-secondary": "--muted",
  "--color-text-tertiary": "--faint",
  "--color-text-inverse": "--surface",
  "--color-text-danger": "--del-ink",
  "--color-text-success": "--add-ink",
  "--color-text-warning": "--warn-ink",
  "--color-border-primary": "--line",
  "--color-border-secondary": "--line",
  "--color-ring-primary": "--accent",
  "--font-sans": "--font",
  "--font-mono": "--mono",
};

export function appThemeVariables(read: (name: string) => string): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [name, from] of Object.entries(themeVariables)) {
    const value = read(from).trim();
    if (value) variables[name] = value;
  }
  return variables;
}

function currentThemeVariables(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  return appThemeVariables((name) => style.getPropertyValue(name));
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

type Ask = { text: string; settle: (send: boolean) => void };

export function McpAppCard({ app, conversationId }: { app: McpAppRef; conversationId: string }) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const [firstTheme] = useState(theme);
  const detail = useMcpAppDetail(app.id, firstTheme);
  return (
    <div className="card mcp-app" data-border={app.prefersBorder ? "1" : undefined}>
      {detail.isLoading ? (
        <>
          <CardHead app={app} />
          <div className="mcp-app-note" role="status">
            <CircleNotchIcon size={15} className="spin accent" />
            {t("mcpApp.opening")}
          </div>
        </>
      ) : detail.data ? (
        <LiveApp app={app} detail={detail.data} conversationId={conversationId} theme={theme} />
      ) : (
        <>
          <CardHead app={app} />
          <div className="mcp-app-note bad" role="alert">
            <WarningCircleIcon size={16} />
            {detail.error instanceof ApiError && detail.error.status === 404 ? (
              <span>
                <b>{t("mcpApp.missing")}</b> {t("mcpApp.missingHelp")}
              </span>
            ) : (
              <>
                <span>{t("mcpApp.failed")}</span>
                <button type="button" className="btn sm" onClick={() => void detail.refetch()}>
                  {t("common.retry")}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function CardHead({ app, mode, onToggle }: { app: McpAppRef; mode?: McpAppDisplayMode; onToggle?: () => void }) {
  const { t } = useI18n();
  const label = mode === "fullscreen" ? t("mcpApp.exitFullscreen") : t("mcpApp.fullscreen");
  return (
    <div className="mcp-app-head">
      <AppsIcon size={15} className="faint" />
      <span className="mcp-app-title">{app.title}</span>
      <span className="mcp-app-server">{t("mcpApp.serverApp", { server: app.connectorName })}</span>
      {onToggle ? (
        <button type="button" className="ib mcp-app-grow" aria-label={label} title={label} onClick={onToggle}>
          {mode === "fullscreen" ? <ArrowsInSimpleIcon size={16} /> : <ArrowsOutSimpleIcon size={16} />}
        </button>
      ) : null}
    </div>
  );
}

function LiveApp({
  app,
  detail,
  conversationId,
  theme,
}: {
  app: McpAppRef;
  detail: McpAppDetail;
  conversationId: string;
  theme: "light" | "dark";
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<McpAppHost | null>(null);
  const modeRef = useRef<McpAppDisplayMode>("inline");
  const [mode, setMode] = useState<McpAppDisplayMode>("inline");
  const [height, setHeight] = useState(mcpAppDefaultHeight);
  const [waiting, setWaiting] = useState(0);
  const [ask, setAsk] = useState<Ask | null>(null);
  const askRef = useRef<Ask | null>(null);

  const dimensions = useCallback(
    (current: McpAppDisplayMode): McpAppHostContext["containerDimensions"] =>
      current === "fullscreen"
        ? { width: window.innerWidth, height: window.innerHeight }
        : { width: stage.current?.clientWidth ?? 0, maxHeight: mcpAppMaxHeight },
    [],
  );

  const switchMode = useCallback(
    (next: McpAppDisplayMode) => {
      modeRef.current = next;
      setMode(next);
      host.current?.contextChanged({ displayMode: next, containerDimensions: dimensions(next) });
      return next;
    },
    [dimensions],
  );

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let disposed = false;
    const context = (): McpAppHostContext => ({
      theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
      styles: { variables: currentThemeVariables() },
      displayMode: modeRef.current,
      availableDisplayModes: ["inline", "fullscreen"],
      containerDimensions: dimensions(modeRef.current),
      locale,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      platform: matchMedia("(pointer: coarse)").matches ? "mobile" : "web",
      userAgent: "polen",
      deviceCapabilities: {
        touch: matchMedia("(pointer: coarse)").matches,
        hover: matchMedia("(hover: hover)").matches,
      },
      toolInfo: {
        tool: {
          name: detail.tool,
          title: detail.title,
          ...(detail.description ? { description: detail.description } : {}),
          inputSchema: { type: "object" },
        },
      },
    });
    const waitingOn = new Set<string>();
    const leave = withdrawOnLeave({
      target: window,
      pending: () => waitingOn,
      withdraw: (approvalId) => mcpAppsApi.withdrawApproval(app.id, approvalId),
      withdrawn: () => {
        void client.invalidateQueries({ queryKey: ["approvals", conversationId] });
        void client.invalidateQueries({ queryKey: ["approvals", "pending"] });
      },
    });
    const callTool = async (call: { name: string; arguments: Record<string, unknown> }): Promise<McpCallResult> => {
      let answer = await mcpAppsApi.callTool(app.id, call);
      if (answer.status === "needs_approval") {
        const approvalId = answer.approval.id;
        waitingOn.add(approvalId);
        if (disposed) {
          leave();
          throw new Error("The app was closed.");
        }
        if (modeRef.current === "fullscreen") switchMode("inline");
        setWaiting((count) => count + 1);
        void client.invalidateQueries({ queryKey: ["approvals", conversationId] });
        try {
          while (answer.status === "needs_approval") {
            await pause(approvalPollMs);
            if (disposed) throw new Error("The app was closed.");
            answer = await mcpAppsApi.callTool(app.id, { ...call, approvalId });
          }
        } finally {
          waitingOn.delete(approvalId);
          if (!disposed) setWaiting((count) => Math.max(0, count - 1));
        }
      }
      if (answer.status === "ok") return answer.result;
      throw new Error(`The call was refused: ${answer.reason}.`);
    };
    const created = createMcpAppHost({
      hostContext: context,
      toolCall: { arguments: detail.input, result: detail.result },
      post: (message) => element.contentWindow?.postMessage(message, "*"),
      callTool,
      readResource: async ({ uri }) => {
        const answer = await mcpAppsApi.readResource(app.id, uri);
        if (answer.status !== "ok") throw new Error(`The read was refused: ${answer.reason}.`);
        return { contents: answer.contents };
      },
      openLink: async (url) => {
        if (document.activeElement !== element) throw new Error("Links open only from a click inside the app.");
        window.open(url, "_blank", "noopener,noreferrer");
      },
      sendMessage: (text) =>
        new Promise<void>((resolve, reject) => {
          if (askRef.current) {
            reject(new Error("Another message is waiting for the person."));
            return;
          }
          const next: Ask = {
            text,
            settle: (send) => {
              askRef.current = null;
              setAsk(null);
              if (!send) {
                reject(new Error("Declined by the person."));
                return;
              }
              api
                .send(conversationId, { text })
                .then((sent) => {
                  rememberSentMessages(client, conversationId, sent);
                  resolve();
                })
                .catch(reject);
            },
          };
          askRef.current = next;
          setAsk(next);
        }),
      requestDisplayMode: async (next) => switchMode(next),
      onSize: (next) => {
        if (modeRef.current === "inline") setHeight(next);
      },
    });
    host.current = created;
    const heard = (event: MessageEvent) => {
      if (event.source && event.source === element.contentWindow) created.receive(event.data);
    };
    window.addEventListener("message", heard);
    return () => {
      disposed = true;
      leave();
      askRef.current?.settle(false);
      created.dispose();
      host.current = null;
      window.removeEventListener("message", heard);
    };
  }, [app.id, detail, conversationId, locale, client, dimensions, switchMode]);

  useEffect(() => {
    host.current?.contextChanged({ theme, styles: { variables: currentThemeVariables() } });
  }, [theme]);

  useEffect(() => {
    if (mode !== "fullscreen") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      switchMode("inline");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mode, switchMode]);

  return (
    <div className={mode === "fullscreen" ? "mcp-app-box full" : "mcp-app-box"}>
      <CardHead app={app} mode={mode} onToggle={() => switchMode(mode === "fullscreen" ? "inline" : "fullscreen")} />
      <div className="mcp-app-stage" ref={stage}>
        <iframe
          ref={frame}
          className="mcp-app-frame"
          title={t("mcpApp.serverApp", { server: app.connectorName })}
          src={detail.previewUrl}
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          {...(detail.permissions.includes("clipboardWrite") ? { allow: "clipboard-write" } : {})}
          style={mode === "inline" ? { height } : undefined}
        />
      </div>
      {waiting > 0 ? (
        <div className="mcp-app-note" role="status">
          <HourglassMediumIcon size={15} className="accent" />
          {t("mcpApp.waitingApproval")}
        </div>
      ) : null}
      {ask ? (
        <div
          className="mcp-app-ask"
          role="alertdialog"
          aria-label={t("mcpApp.messageTitle", { server: app.connectorName })}
        >
          <b>{t("mcpApp.messageTitle", { server: app.connectorName })}</b>
          <p className="mcp-app-ask-text">{ask.text}</p>
          <div className="mcp-app-ask-row">
            <button type="button" className="btn sm" onClick={() => ask.settle(false)}>
              {t("mcpApp.notNow")}
            </button>
            <button type="button" className="btn sm p" autoFocus onClick={() => ask.settle(true)}>
              {t("mcpApp.send")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
