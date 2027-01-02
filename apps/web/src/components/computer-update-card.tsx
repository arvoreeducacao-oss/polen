import { CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import { ArrowCircleUpIcon } from "./icons.tsx";
import { useComputerUpdate } from "../lib/computer-update.ts";
import { useI18n } from "../lib/i18n.tsx";
import "../screens/desktop-release/desktop-release.css";

export function ComputerUpdateCardView({
  collapsed,
  busy,
  onUpdate,
  onDismiss,
}: {
  collapsed: boolean;
  busy: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const title = t("computer.update.title");
  if (collapsed) {
    return (
      <button
        type="button"
        className="ni desktop-update-rail"
        aria-label={`${title}. ${t("computer.update.action")}`}
        title={`${title}. ${t("computer.update.help")}`}
        onClick={onUpdate}
        disabled={busy}
        data-el="computer-update"
      >
        <span className="desktop-update-rail-icon" aria-hidden="true">
          {busy ? <CircleNotchIcon size={16} className="spin" /> : <ArrowCircleUpIcon size={16} />}
          <span className="desktop-update-dot" />
        </span>
        <span className="side-label">{title}</span>
      </button>
    );
  }
  return (
    <div className="desktop-update" role="status" data-el="computer-update">
      <div className="desktop-update-head">
        <span className="desktop-update-icon" aria-hidden="true">
          <ArrowCircleUpIcon size={14} />
        </span>
        <span className="desktop-update-title">{title}</span>
        <button
          type="button"
          className="ib desktop-update-dismiss"
          aria-label={t("computer.update.dismiss")}
          title={t("computer.update.dismiss")}
          onClick={onDismiss}
        >
          <XIcon size={13} />
        </button>
      </div>
      <p className="desktop-update-text">{t("computer.update.help")}</p>
      <button type="button" className="btn sm p" onClick={onUpdate} disabled={busy}>
        {busy ? (
          <CircleNotchIcon size={14} className="spin" aria-hidden="true" />
        ) : (
          <ArrowCircleUpIcon size={14} aria-hidden="true" />
        )}
        {t("computer.update.action")}
      </button>
    </div>
  );
}

export function ComputerUpdateCard({ collapsed }: { collapsed: boolean }) {
  const { outdated, busy, update, dismiss } = useComputerUpdate();
  if (!outdated) return null;
  return <ComputerUpdateCardView collapsed={collapsed} busy={busy} onUpdate={update} onDismiss={dismiss} />;
}
