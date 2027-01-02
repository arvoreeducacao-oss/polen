import { PushPinIcon, PushPinSlashIcon } from "../../components/icons.tsx";
import { useEffect, useState, type ReactNode } from "react";
import { maxDrivePins } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { usePinToggle, type PinTarget } from "./shortcuts.ts";
import "./pin-parts.css";

const toastMs = 6000;

type PinNotice =
  { kind: "pinned"; target: PinTarget; session: number } | { kind: "failed"; message: string; session: number };

export type PinActions = {
  isPinned: (itemId: string) => boolean;
  ready: boolean;
  busy: boolean;
  setPinned: (target: PinTarget, pin: boolean) => void;
  toast: ReactNode;
};

export function usePinActions(): PinActions {
  const { t } = useI18n();
  const { isPinned, ready, toggle } = usePinToggle();
  const [notice, setNotice] = useState<PinNotice | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), toastMs);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const setPinned = (target: PinTarget, pin: boolean) => {
    toggle.mutate(
      { target, pin },
      {
        onSuccess: () =>
          setNotice((current) => (pin ? { kind: "pinned", target, session: (current?.session ?? 0) + 1 } : null)),
        onError: (error) =>
          setNotice((current) => ({
            kind: "failed",
            message:
              error instanceof ApiError && error.code === "too_many"
                ? t("drive.pin.tooMany", { count: maxDrivePins })
                : t("drive.pin.failed", { title: target.title }),
            session: (current?.session ?? 0) + 1,
          })),
      },
    );
  };

  const toast = notice ? (
    <div className="pin-toast" role={notice.kind === "failed" ? "alert" : "status"} key={notice.session}>
      {notice.kind === "pinned" ? (
        <>
          <PushPinIcon size={18} weight="fill" className="pin-toast-icon" aria-hidden="true" />
          <span className="pin-toast-text">{t("drive.pin.added", { title: notice.target.title })}</span>
          <button
            type="button"
            className="pin-toast-undo"
            onClick={() => {
              setNotice(null);
              toggle.mutate({ target: notice.target, pin: false });
            }}
          >
            {t("drive.pin.undo")}
          </button>
        </>
      ) : (
        <span className="pin-toast-text">{notice.message}</span>
      )}
    </div>
  ) : null;

  return { isPinned, ready, busy: toggle.isPending, setPinned, toast };
}

export function PinButton({ target, actions }: { target: PinTarget; actions: PinActions }) {
  const { t } = useI18n();
  if (!actions.ready) return null;
  const pinned = actions.isPinned(target.itemId);
  const label = t(pinned ? "drive.pin.unpin" : "drive.pin.pin");
  return (
    <button
      type="button"
      className={`ib pin-button${pinned ? " on" : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={pinned}
      disabled={actions.busy}
      onClick={() => actions.setPinned(target, !pinned)}
      data-el="pin"
    >
      <PushPinIcon size={18} weight={pinned ? "fill" : "bold"} />
    </button>
  );
}

export function PinMenuRow({
  target,
  actions,
  onDone,
}: {
  target: PinTarget;
  actions: PinActions;
  onDone: () => void;
}) {
  const { t } = useI18n();
  if (!actions.ready) return null;
  const pinned = actions.isPinned(target.itemId);
  return (
    <button
      className="menu-row"
      role="menuitem"
      onClick={() => {
        onDone();
        actions.setPinned(target, !pinned);
      }}
    >
      {pinned ? <PushPinSlashIcon size={15} className="menu-icon" /> : <PushPinIcon size={15} className="menu-icon" />}
      {t(pinned ? "drive.pin.unpin" : "drive.pin.pin")}
    </button>
  );
}

export function PinMark() {
  const { t } = useI18n();
  return (
    <span className="pin-mark" role="img" aria-label={t("drive.recent.pinned")} title={t("drive.recent.pinned")}>
      <PushPinIcon size={13} weight="fill" />
    </span>
  );
}
