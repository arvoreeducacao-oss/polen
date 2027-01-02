import {
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  HardDrivesIcon,
  TableIcon,
  WarningCircleIcon,
} from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  type LiveViewCell,
  LiveViewFrameEvent,
  type LiveViewFrameFont,
  liveViewLimits,
  type LiveViewPart,
  liveViewReadyTimeoutMs,
  type LiveViewRenderMessage,
  type LiveViewTable,
  type LiveViewThemeMessage,
  polenFrameMessage,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError, api } from "../../../lib/api.ts";
import { rememberSentMessages } from "../../../lib/conversation-stream.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { loadDeckFonts } from "../../deck/deck-fonts.ts";
import { useDriveStatus } from "../../drive/api.ts";
import { useSaveToDrive } from "../../drive/save-dialog.tsx";
import { artifactHref } from "../artifacts/artifact-card.tsx";
import { useAppliedThemeName } from "../shared/hooks.ts";
import { liveViewsApi } from "./api.ts";
import { clearLiveViewState, noteLiveViewState, pendingLiveViewState, sentLiveViewState } from "./live-view-store.ts";
import "./live-views.css";

export const liveViewFrameUrl = "/api/live-view-frame";

const appVariables: Record<string, string> = {
  "--bg": "--bg",
  "--surface": "--surface",
  "--text": "--text",
  "--muted": "--muted",
  "--faint": "--faint",
  "--line": "--line",
  "--accent": "--accent",
  "--accent-ink": "--accent-ink",
  "--accent-soft": "--accent-soft",
  "--accent-text": "--accent-text",
  "--good": "--add-ink",
  "--good-soft": "--add",
  "--bad": "--del-ink",
  "--bad-soft": "--del",
};

export function liveViewVariables(read: (name: string) => string): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [name, from] of Object.entries(appVariables)) {
    const value = read(from).trim();
    if (value) variables[name] = value;
  }
  return variables;
}

function currentVariables(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  return liveViewVariables((name) => style.getPropertyValue(name));
}

let fonts: Promise<LiveViewFrameFont[]> | null = null;

function liveViewFonts(): Promise<LiveViewFrameFont[]> {
  fonts ??= loadDeckFonts(["Figtree"]).catch(() => []);
  return fonts;
}

export function frameHeight(height: number): number {
  return Math.round(Math.min(Math.max(height, liveViewLimits.minHeight), liveViewLimits.maxHeight));
}

type Phase = "opening" | "ready" | "failed";

export function LiveViewCard({
  part,
  conversationId,
  messageId,
  settled = true,
}: {
  part: LiveViewPart;
  conversationId: string;
  messageId: string;
  settled?: boolean;
}) {
  if (part.status === "building") return <LiveViewBuilding title={part.title} />;
  if (part.status === "dropped") return null;
  return <LiveViewFrame part={part} conversationId={conversationId} messageId={messageId} settled={settled} />;
}

export function LiveViewBuilding({ title }: { title: string }) {
  const { t } = useI18n();
  return (
    <div className="lv-card lv-building" aria-busy="true">
      <div className="lv-head">
        {title ? <span className="lv-title">{title}</span> : <span className="skeleton lv-sk-title" />}
        <span className="lv-badge" role="status">
          <span className="lv-dot" aria-hidden="true" />
          {t("liveView.building")}
        </span>
      </div>
      <LiveViewSkeleton />
    </div>
  );
}

function LiveViewSkeleton() {
  return (
    <div className="lv-skeleton" aria-hidden="true">
      <div className="lv-sk-kpis">
        <span className="skeleton-fill lv-sk-kpi" />
        <span className="skeleton-fill lv-sk-kpi" />
        <span className="skeleton-fill lv-sk-kpi" />
      </div>
      <span className="skeleton lv-sk-bar" style={{ width: "88%" }} />
      <span className="skeleton lv-sk-bar" style={{ width: "64%" }} />
      <span className="skeleton lv-sk-bar" style={{ width: "76%" }} />
      <span className="skeleton lv-sk-bar" style={{ width: "42%" }} />
    </div>
  );
}

function LiveViewFrame({
  part,
  conversationId,
  messageId,
  settled,
}: {
  part: LiveViewPart;
  conversationId: string;
  messageId: string;
  settled: boolean;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const theme = useAppliedThemeName();
  const frame = useRef<HTMLIFrameElement>(null);
  const rendered = useRef(false);
  const asking = useRef(false);
  const lastLabel = useRef<string | null>(null);
  const themeRef = useRef(theme);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>("opening");
  const [height, setHeight] = useState(0);
  const [note, setNote] = useState<MessageKey | null>(null);

  const post = useCallback((message: LiveViewRenderMessage | LiveViewThemeMessage) => {
    frame.current?.contentWindow?.postMessage(message, "*");
  }, []);

  const render = useCallback(() => {
    if (rendered.current) return;
    rendered.current = true;
    void liveViewFonts().then((loaded) =>
      post({
        type: "polen:live:render",
        html: part.html,
        table: part.table,
        theme: themeRef.current,
        variables: currentVariables(),
        fonts: loaded,
        locale,
      }),
    );
  }, [post, part.html, part.table, locale]);

  const ask = useCallback(
    async (text: string) => {
      if (asking.current) return;
      asking.current = true;
      setNote(null);
      const pending = pendingLiveViewState(conversationId);
      const view =
        pending && pending.viewId === part.id
          ? sentLiveViewState(pending)
          : { messageId, viewId: part.id, label: lastLabel.current ?? part.title };
      try {
        const sent = await api.send(conversationId, { text, view });
        rememberSentMessages(client, conversationId, sent);
        clearLiveViewState(conversationId, part.id);
      } catch (error) {
        setNote(error instanceof ApiError && error.status === 409 ? "liveView.busy" : "liveView.actionFailed");
      } finally {
        asking.current = false;
      }
    },
    [client, conversationId, messageId, part.id, part.title],
  );

  const handle = useCallback(
    (event: LiveViewFrameEvent) => {
      const touched = document.activeElement === frame.current;
      switch (event.type) {
        case "polen:live:loaded":
          render();
          return;
        case "polen:live:ready":
          setHeight(frameHeight(event.height));
          setPhase("ready");
          return;
        case "polen:live:size":
          setHeight(frameHeight(event.height));
          return;
        case "polen:live:error":
          setPhase("failed");
          return;
        case "polen:live:state":
          if (!touched) return;
          lastLabel.current = event.label;
          noteLiveViewState(conversationId, {
            messageId,
            viewId: part.id,
            label: event.label,
            title: part.title,
            ...(event.state ? { state: event.state } : {}),
          });
          return;
        case "polen:live:ask":
          if (touched) void ask(event.text);
          return;
      }
    },
    [render, ask, conversationId, messageId, part.id, part.title],
  );

  const handleRef = useRef(handle);
  useEffect(() => {
    handleRef.current = handle;
  }, [handle]);

  useEffect(() => {
    rendered.current = false;
    setPhase("opening");
    const timer = setTimeout(
      () => setPhase((current) => (current === "opening" ? "failed" : current)),
      liveViewReadyTimeoutMs,
    );
    const listen = (event: MessageEvent) => {
      const element = frame.current;
      if (!element || event.source !== element.contentWindow) return;
      const parsed = LiveViewFrameEvent.safeParse(polenFrameMessage(event.data));
      if (parsed.success) handleRef.current(parsed.data);
    };
    window.addEventListener("message", listen);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("message", listen);
    };
  }, [attempt]);

  useEffect(() => {
    if (themeRef.current === theme) return;
    themeRef.current = theme;
    if (rendered.current) post({ type: "polen:live:theme", theme, variables: currentVariables() });
  }, [theme, post]);

  const failed = phase === "failed";
  return (
    <div className="lv-card" data-phase={phase}>
      {failed ? (
        <LiveViewFailure title={part.title} table={part.table} onRetry={() => setAttempt((value) => value + 1)} />
      ) : (
        <div className="lv-stage" style={phase === "ready" ? { height } : undefined}>
          {phase === "opening" ? (
            <div className="lv-opening" role="status" aria-label={t("liveView.opening")}>
              <span className="lv-title">{part.title}</span>
              <LiveViewSkeleton />
            </div>
          ) : null}
          <iframe
            key={attempt}
            ref={frame}
            className="lv-frame"
            title={t("liveView.frameTitle", { title: part.title })}
            src={liveViewFrameUrl}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            onLoad={render}
            style={phase === "ready" ? { height } : undefined}
          />
        </div>
      )}
      <LiveViewFooter part={part} conversationId={conversationId} messageId={messageId} note={note} settled={settled} />
    </div>
  );
}

export function LiveViewFailure({
  title,
  table,
  onRetry,
}: {
  title: string;
  table: LiveViewTable | null;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="lv-head">
        <span className="lv-title">{title}</span>
      </div>
      <div className="lv-failed" role="alert">
        <WarningCircleIcon size={18} className="lv-failed-icon" />
        <div className="lv-failed-text">
          <strong>{t("liveView.failed")}</strong>
          <span>{table ? t("liveView.failedWithTable") : t("liveView.failedNoTable")}</span>
        </div>
        <button type="button" className="btn sm" onClick={onRetry}>
          <ArrowsClockwiseIcon size={14} />
          {t("common.retry")}
        </button>
      </div>
      {table ? <LiveViewTableView table={table} /> : null}
    </>
  );
}

function cellText(cell: LiveViewCell, number: (value: number) => string): string {
  if (cell === null) return "";
  if (typeof cell === "number") return number(cell);
  return String(cell);
}

export function numericColumns(table: LiveViewTable): boolean[] {
  return table.columns.map((_, column) => {
    const cells = table.rows.map((row) => row[column] ?? null).filter((cell) => cell !== null);
    return cells.length > 0 && cells.every((cell) => typeof cell === "number");
  });
}

export function LiveViewTableView({ table }: { table: LiveViewTable }) {
  const { number } = useI18n();
  const numeric = numericColumns(table);
  return (
    <div className="lv-table-wrap">
      <table className="lv-table">
        <thead>
          <tr>
            {table.columns.map((column, index) => (
              <th key={index} scope="col" data-number={numeric[index] ? "1" : undefined}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} data-number={numeric[cellIndex] ? "1" : undefined}>
                  {cellText(cell, number)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Label({ long, short }: { long: string; short: string }) {
  return (
    <>
      <span className="lv-long">{long}</span>
      <span className="lv-short" aria-hidden="true">
        {short}
      </span>
    </>
  );
}

function LiveViewFooter({
  part,
  conversationId,
  messageId,
  note,
  settled,
}: {
  part: LiveViewPart;
  conversationId: string;
  messageId: string;
  note: MessageKey | null;
  settled: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const drive = useDriveStatus();
  const [working, setWorking] = useState<"open" | "save" | null>(null);
  const [failure, setFailure] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const sheet = part.table !== null;

  const run = async (kind: "open" | "save", shape: "sheet" | "page") => {
    setWorking(kind);
    setFailure(false);
    try {
      return await liveViewsApi.artifact(conversationId, messageId, part.id, shape);
    } catch {
      setFailure(true);
      return null;
    } finally {
      setWorking(null);
    }
  };

  const open = async () => {
    const created = await run("open", sheet ? "sheet" : "page");
    if (created) navigate(artifactHref(location.pathname, location.search, created.artifactId, created.version));
  };

  const save = async () => {
    const created = await run("save", "page");
    if (created) setSavingId(created.artifactId);
  };

  const pageId = part.pageArtifactId ?? savingId;
  const openLabel = sheet
    ? { long: t("liveView.openSheet"), short: t("liveView.openSheetShort") }
    : { long: t("liveView.openBeside"), short: t("liveView.openBesideShort") };
  const message = failure ? t("liveView.actionFailed") : note ? t(note) : null;

  return (
    <div className="lv-foot">
      <div className="lv-source">
        {message ? (
          <span className="lv-note" role="status">
            {message}
          </span>
        ) : part.source ? (
          <>
            <ArrowsClockwiseIcon size={13} aria-hidden="true" />
            <span>{part.source}</span>
          </>
        ) : null}
      </div>
      <div className="lv-actions">
        <button
          type="button"
          className="btn sm"
          onClick={() => void open()}
          disabled={working !== null || !settled}
          aria-label={openLabel.long}
          title={openLabel.long}
        >
          {sheet ? <TableIcon size={15} /> : <ArrowSquareOutIcon size={15} />}
          <Label {...openLabel} />
        </button>
        {drive.data?.state === "ready" ? (
          pageId ? (
            <LiveViewDriveButton id={pageId} title={part.title} openNow={savingId === pageId} />
          ) : (
            <SaveButton onClick={() => void save()} disabled={working !== null || !settled} />
          )
        ) : null}
      </div>
    </div>
  );
}

function SaveButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="btn sm"
      onClick={onClick}
      disabled={disabled}
      aria-label={t("liveView.save")}
      title={t("liveView.save")}
    >
      <HardDrivesIcon size={15} />
      <Label long={t("liveView.save")} short={t("liveView.saveShort")} />
    </button>
  );
}

function LiveViewDriveButton({ id, title, openNow }: { id: string; title: string; openNow: boolean }) {
  const { t } = useI18n();
  const save = useSaveToDrive({ kind: "artifact", id, title });
  const opened = useRef(false);
  const { available, start } = save;

  useEffect(() => {
    if (!openNow || opened.current || !available) return;
    opened.current = true;
    start();
  }, [openNow, available, start]);

  if (save.saved && save.folderHref) {
    const label = t(save.failed ? "drive.save.syncFailed" : "drive.save.inDrive");
    return (
      <Link
        to={save.folderHref}
        className={`btn sm drive-saved${save.failed ? " failed" : ""}`}
        title={label}
        aria-label={label}
      >
        {save.failed ? <WarningCircleIcon size={15} /> : <HardDrivesIcon size={15} />}
        <Label long={t("drive.save.inDriveShort")} short={t("drive.save.inDriveShort")} />
      </Link>
    );
  }
  return (
    <>
      <SaveButton onClick={start} disabled={!available} />
      {save.dialog}
    </>
  );
}
