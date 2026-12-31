import { XIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { maxDriveTitleLength } from "@polen/shared";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { useI18n } from "../../lib/i18n.tsx";

export function DriveDialog({
  open,
  onClose,
  title,
  describedBy,
  initialFocus,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  describedBy?: string;
  initialFocus: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useDismiss(open, panel, onClose);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    initialFocus.current?.focus();
    return () => opener?.focus();
  }, [open, initialFocus]);

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog"
        data-state={presence.state}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
      >
        <div className="row drive-dialog-head">
          <h2 className="h2" id={titleId}>
            {title}
          </h2>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function DriveNameDialog({
  open,
  title,
  initial,
  submitLabel,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  initial: string;
  submitLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const trimmed = name.trim();

  const submit = async () => {
    if (!trimmed || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <DriveDialog open={open} onClose={onClose} title={title} initialFocus={input}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="lbl" htmlFor={inputId}>
          {t("drive.name")}
        </label>
        <div className="field">
          <input
            ref={input}
            id={inputId}
            maxLength={maxDriveTitleLength}
            value={name}
            placeholder={t("drive.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        {failed ? (
          <p className="help err" role="alert">
            {t("drive.nameFailed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!trimmed || trimmed === initial || busy}>
            {submitLabel}
          </button>
        </div>
      </form>
    </DriveDialog>
  );
}

export function DriveMoveDialog({
  open,
  folder,
  count,
  onAnswer,
}: {
  open: boolean;
  folder: string;
  count: number;
  onAnswer: (move: boolean) => void;
}) {
  const { t, plural } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const bodyId = useId();
  return (
    <DriveDialog
      open={open}
      onClose={() => onAnswer(false)}
      title={t("drive.moveConfirmTitle")}
      describedBy={bodyId}
      initialFocus={cancel}
    >
      <p className="sub2" id={bodyId}>
        {plural("drive.moveConfirmBody", count, { folder })}
      </p>
      <div className="dialog-actions">
        <span className="sp" />
        <button ref={cancel} type="button" className="btn g" onClick={() => onAnswer(false)}>
          {t("common.cancel")}
        </button>
        <button type="button" className="btn p" onClick={() => onAnswer(true)}>
          {t("drive.moveConfirm")}
        </button>
      </div>
    </DriveDialog>
  );
}
