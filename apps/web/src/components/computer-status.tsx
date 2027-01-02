import { CircleNotchIcon } from "@phosphor-icons/react";
import { ArrowClockwiseIcon, PlugSlashIcon } from "./icons.tsx";
import { useState } from "react";
import { checkComputer } from "../lib/computer.ts";
import { useComputerStatus, type ComputerStatus } from "../lib/computer-update.ts";
import { useI18n } from "../lib/i18n.tsx";
import { Rastro } from "./rastro.tsx";
import "../screens/desktop-release/desktop-release.css";
import "./computer-status.css";

function RetryButton() {
  const { t } = useI18n();
  const [checking, setChecking] = useState(false);
  return (
    <button
      type="button"
      className="btn sm"
      disabled={checking}
      onClick={() => {
        setChecking(true);
        void checkComputer().finally(() => setChecking(false));
      }}
    >
      {checking ? (
        <CircleNotchIcon size={14} className="spin" aria-hidden="true" />
      ) : (
        <ArrowClockwiseIcon size={14} weight="bold" aria-hidden="true" />
      )}
      {t("computer.tryNow")}
    </button>
  );
}

export function ComputerStatusView({
  status,
  collapsed = false,
  floating = false,
}: {
  status: ComputerStatus;
  collapsed?: boolean;
  floating?: boolean;
}) {
  const { t } = useI18n();
  if (status === "ready") return null;
  const title = t(`computer.${status}.title`);
  if (status !== "unavailable") {
    return (
      <div
        className="computer-status rastro-drawing"
        role="status"
        aria-label={title}
        title={collapsed ? title : undefined}
        data-el="computer-status"
      >
        <Rastro size={18} />
        <span className="side-label">{title}</span>
      </div>
    );
  }
  if (collapsed) {
    return (
      <button
        type="button"
        className="ni computer-status-rail"
        aria-label={`${title}. ${t("computer.tryNow")}`}
        title={`${title}. ${t("computer.unavailable.help")}`}
        onClick={() => void checkComputer()}
        data-el="computer-status"
      >
        <PlugSlashIcon size={19} weight="bold" aria-hidden="true" />
        <span className="side-label">{title}</span>
      </button>
    );
  }
  return (
    <div
      className={`desktop-update${floating ? " computer-status-floating" : ""}`}
      role="alert"
      data-el="computer-status"
    >
      <div className="desktop-update-head">
        <PlugSlashIcon size={18} weight="bold" className="computer-status-plug" aria-hidden="true" />
        <span className="desktop-update-title">{title}</span>
      </div>
      <p className="desktop-update-text">{t("computer.unavailable.help")}</p>
      <RetryButton />
    </div>
  );
}

export function SidebarComputerStatus({ collapsed }: { collapsed: boolean }) {
  return <ComputerStatusView status={useComputerStatus()} collapsed={collapsed} />;
}

export function FloatingComputerStatus() {
  const status = useComputerStatus();
  return status === "unavailable" ? <ComputerStatusView status={status} floating /> : null;
}

export function ComputerUnavailable() {
  const { t } = useI18n();
  return (
    <div className="center-state" role="alert">
      <div className="box">
        <PlugSlashIcon size={22} className="computer-status-plug" aria-hidden="true" />
        <div style={{ fontWeight: 500 }}>{t("computer.unavailable.title")}</div>
        <p className="sub2">{t("computer.unavailable.help")}</p>
        <RetryButton />
      </div>
    </div>
  );
}
