import { CaretDownIcon, PlusIcon } from "@phosphor-icons/react";
import {
  ArchiveIcon,
  ExportIcon,
  MicrophoneIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
  WaveformIcon,
} from "./icons.tsx";
import { useState, type CSSProperties, type ReactNode } from "react";
import { ApiError } from "../lib/api.ts";
import { computerStateOf, useComputerState } from "../lib/computer.ts";
import { useI18n } from "../lib/i18n.tsx";
import { usePhoneWidth } from "../lib/layout.tsx";
import { readSidebarHint } from "../lib/sidebar-hint.ts";
import { ComputerUnavailable } from "./computer-status.tsx";

const skeletonLines = ["42%", "100%", "94%", "78%"];

export function SkeletonText({ width, className }: { width: number | string; className?: string }) {
  return (
    <span className={className ? `skeleton-line ${className}` : "skeleton-line"} style={{ width }} aria-hidden="true">
      {"\u200b"}
      <span className="skeleton-text" />
    </span>
  );
}

export function SkeletonIcon({ size = 16 }: { size?: number }) {
  return (
    <span
      className="skeleton-icon"
      style={size === 16 ? undefined : { width: size, height: size }}
      aria-hidden="true"
    />
  );
}

export function LoadingNote() {
  const { t } = useI18n();
  return (
    <span className="sr-only" role="status">
      {t("common.loading")}
    </span>
  );
}

export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="center-state loading-state" role="status">
      <span className="sr-only">{label ?? t("common.loading")}</span>
      <div className="skeleton-stack" aria-hidden="true">
        {skeletonLines.map((width, index) => (
          <span key={index} className={`skeleton${index === 0 ? " skeleton-title" : ""}`} style={{ width }} />
        ))}
        <span className="skeleton skeleton-block" />
      </div>
    </div>
  );
}

export function ThreadSkeleton({ className = "col" }: { className?: string }) {
  return (
    <div className={className} aria-hidden="true">
      <div className="msg-u">
        <div className="stack">
          <div className="bubble skeleton-fill">
            <SkeletonText width={260} />
          </div>
        </div>
      </div>
      <div className="msg-a">
        <div className="answer">
          <p>
            <SkeletonText width="100%" />
            <SkeletonText width="96%" />
            <SkeletonText width="58%" />
          </p>
          <p>
            <SkeletonText width="92%" />
            <SkeletonText width="74%" />
          </p>
        </div>
      </div>
    </div>
  );
}

export function ComposerSkeleton({
  placeholder,
  tools = true,
  picker = true,
}: {
  placeholder: string;
  tools?: boolean;
  picker?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="composer" aria-hidden="true">
      <textarea rows={1} placeholder={placeholder} readOnly tabIndex={-1} />
      <div className="ctools">
        <span className="cbtn o">
          <PlusIcon size={16} />
        </span>
        {tools ? (
          <span className="cbtn">
            <SlidersHorizontalIcon size={16} />
            <span className="wide-only">{t("composer.tools")}</span>
          </span>
        ) : null}
        <span className="sp" />
        {picker ? (
          <span className="model-wrap">
            <span className="model">
              <SkeletonIcon />
              <SkeletonText width={92} className="model-label" />
              <CaretDownIcon size={12} weight="bold" className="model-caret" />
            </span>
          </span>
        ) : null}
        <span className="mic-split">
          <span className="cbtn">
            <MicrophoneIcon size={16} />
          </span>
        </span>
        <span className="send" data-mode="voice">
          <span className="send-icon" data-icon="voice">
            <WaveformIcon size={16} />
          </span>
        </span>
      </div>
    </div>
  );
}

export function ConversationSkeleton() {
  const { t } = useI18n();
  return (
    <main className="main">
      <LoadingNote />
      <div className="top b chat-top" aria-hidden="true">
        <span className="t">
          <SkeletonText width={220} />
        </span>
        <span className="sp" />
        <span className="btn sm skeleton-fill">
          <ArchiveIcon size={15} />
          <span className="top-label">{t("chat.archive")}</span>
        </span>
        <span className="btn sm skeleton-fill">
          <ExportIcon size={15} />
          <span className="top-label">{t("chat.export")}</span>
        </span>
      </div>
      <div className="scroll">
        <ThreadSkeleton />
      </div>
      <div className="col composer-dock">
        <ComposerSkeleton placeholder={t("composer.reply")} />
      </div>
    </main>
  );
}

export function ShellSkeleton({ page }: { page?: ReactNode }) {
  const [hint] = useState(readSidebarHint);
  const computer = useComputerState();
  const phone = usePhoneWidth();
  return (
    <div className="app">
      {phone ? null : (
        <aside
          className={`side${hint.collapsed ? " collapsed" : ""}`}
          aria-hidden="true"
          style={{ "--side-width": `${hint.width}px` } as CSSProperties}
        >
          {hint.collapsed ? null : (
            <div className="skeleton-stack skeleton-side">
              <span className="skeleton" style={{ width: "46%", height: 22 }} />
              {["82%", "64%", "70%", "58%", "66%"].map((width, index) => (
                <span key={index} className="skeleton" style={{ width }} />
              ))}
            </div>
          )}
        </aside>
      )}
      <main className="main">{computer === "unavailable" ? <ComputerUnavailable /> : (page ?? <Loading />)}</main>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const offline = error instanceof ApiError && error.code === "offline";
  const computer = error instanceof ApiError && computerStateOf(error.code) !== null;
  return (
    <div className="center-state" role="alert">
      <div className="box">
        <WarningCircleIcon size={22} className="muted" />
        <div style={{ fontWeight: 500 }}>{t(computer ? "computer.unavailable.title" : "common.somethingWrong")}</div>
        {offline ? <p className="sub2">{t("common.offline")}</p> : null}
        {onRetry ? (
          <button className="btn sm" onClick={onRetry}>
            {t("common.retry")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  art,
  title,
  children,
}: {
  icon?: ReactNode;
  art?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="center-state">
      <div className="box empty-box">
        {art ? (
          <span className="empty-art" aria-hidden="true">
            {art}
          </span>
        ) : (
          <span className="empty-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <div className="empty-title">{title}</div>
        {children}
      </div>
    </div>
  );
}
