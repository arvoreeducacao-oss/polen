import { XIcon } from "@phosphor-icons/react";
import { BellIcon, DesktopIcon, DeviceMobileIcon, SignOutIcon } from "../../components/icons.tsx";
import { useEffect, useId, useRef, useState } from "react";
import type { WebSession } from "@polen/shared";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { ErrorState } from "../../components/states.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { leaveThisDevice, useEndSession, useSessions } from "./sessions.ts";

export function orderSessions(sessions: readonly WebSession[]): WebSession[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return (b.lastSeenAt ?? b.createdAt).localeCompare(a.lastSeenAt ?? a.createdAt);
  });
}

function SignOutEverywhereDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = () => setOpen(false);
  useDismiss(open, panel, close);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    return () => opener?.focus();
  }, [open]);

  useEffect(() => {
    if (!presence.mounted) onClose();
  }, [presence.mounted, onClose]);

  const signOut = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.signOutEverywhere();
      await leaveThisDevice();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog sessions-dialog"
        data-state={presence.state}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-body`}
      >
        <div className="row">
          <h2 className="h2" id={titleId}>
            {t("sessions.everywhereTitle")}
          </h2>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={close}>
            <XIcon size={16} />
          </button>
        </div>
        <p className="sub2" id={`${titleId}-body`} style={{ marginTop: 6 }}>
          {t("sessions.everywhereBody")}
        </p>
        {failed ? (
          <p className="help err" role="alert">
            {t("sessions.failed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button ref={cancel} type="button" className="btn g" onClick={close}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void signOut()}>
            <SignOutIcon size={15} />
            {t("sessions.everywhereConfirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

function SessionRow({ session }: { session: WebSession }) {
  const { t, relativeTime } = useI18n();
  const { end, busy, failed } = useEndSession(session);
  const seen = session.lastSeenAt ?? session.createdAt;

  return (
    <li className="session-row">
      <span className="session-icon" aria-hidden="true">
        {session.mobile ? <DeviceMobileIcon size={18} /> : <DesktopIcon size={18} />}
      </span>
      <span className="session-text">
        <span className="session-name">
          {session.agent || t("sessions.unknown")}
          {session.current ? <span className="tag plan">{t("sessions.thisDevice")}</span> : null}
        </span>
        <span className="session-meta">
          {session.current ? t("sessions.activeNow") : t("sessions.lastSeen", { when: relativeTime(seen) })}
          {session.notifications ? (
            <span className="session-bell">
              <BellIcon size={12} aria-hidden="true" />
              {t("sessions.notifications")}
            </span>
          ) : null}
        </span>
        {failed ? (
          <span className="help err" role="alert">
            {t("sessions.failed")}
          </span>
        ) : null}
      </span>
      <button type="button" className="btn sm g session-end" disabled={busy} onClick={() => void end()}>
        {session.current ? t("sessions.leaveThis") : t("sessions.end")}
      </button>
    </li>
  );
}

export function SessionsCard() {
  const { t } = useI18n();
  const sessions = useSessions();
  const [confirming, setConfirming] = useState(0);

  return (
    <section className="sessions-section" aria-labelledby="sessions-title">
      <div className="settings-section">
        <h2 className="h2" id="sessions-title">
          {t("sessions.title")}
        </h2>
      </div>
      <p className="sub2 sessions-help">{t("sessions.help")}</p>
      {sessions.isLoading ? (
        <div className="card sessions-list" aria-busy="true">
          <span className="skeleton sessions-skeleton" />
          <span className="skeleton sessions-skeleton" />
        </div>
      ) : sessions.error ? (
        <div className="card sessions-list">
          <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
        </div>
      ) : (
        <ul className="card sessions-list">
          {orderSessions(sessions.data ?? []).map((session) => (
            <SessionRow key={session.id} session={session} />
          ))}
        </ul>
      )}
      <button type="button" className="btn danger sessions-everywhere" onClick={() => setConfirming((n) => n + 1)}>
        <SignOutIcon size={15} />
        {t("sessions.everywhere")}
      </button>
      {confirming > 0 ? <SignOutEverywhereDialog key={confirming} onClose={() => setConfirming(0)} /> : null}
    </section>
  );
}
