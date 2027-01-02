import { type Icon } from "@phosphor-icons/react";
import {
  AppsIcon,
  ClockIcon,
  DeviceMobileIcon,
  EyeIcon,
  HandPointingIcon,
  LockSimpleIcon,
  SearchIcon,
} from "../../../components/icons.tsx";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PhonePlatform } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../../lib/i18n.tsx";

type Row = { icon: Icon; title: MessageKey; help: MessageKey };

const allowRows: readonly Row[] = [
  { icon: EyeIcon, title: "widget.phone.allow.reads", help: "widget.phone.allow.readsHelp" },
  { icon: ClockIcon, title: "widget.phone.allow.often", help: "widget.phone.allow.oftenHelp" },
  { icon: LockSimpleIcon, title: "widget.phone.allow.sealed", help: "widget.phone.allow.sealedHelp" },
];

const openRow: Row = {
  icon: DeviceMobileIcon,
  title: "widget.phone.steps.open",
  help: "widget.phone.steps.openHelp",
};

const holdHelp: Record<PhonePlatform, MessageKey> = {
  ios: "widget.phone.steps.holdIphone",
  android: "widget.phone.steps.holdAndroid",
};

const platformNames: Record<PhonePlatform, string> = { ios: "iPhone", android: "Android" };

function stepsOn(platform: PhonePlatform): Row[] {
  return [
    { icon: HandPointingIcon, title: "widget.phone.steps.hold", help: holdHelp[platform] },
    { icon: SearchIcon, title: "widget.phone.steps.find", help: "widget.phone.steps.findHelp" },
    { icon: AppsIcon, title: "widget.phone.steps.pick", help: "widget.phone.steps.pickHelp" },
  ];
}

function Rows({ rows, values, ordered }: { rows: readonly Row[]; values: Record<string, string>; ordered?: boolean }) {
  const { t } = useI18n();
  const List = ordered ? "ol" : "ul";
  return (
    <List className="wg-steps">
      {rows.map(({ icon: RowIcon, title, help }) => (
        <li key={title}>
          <RowIcon size={20} aria-hidden="true" />
          <span>
            <b>{t(title, values)}</b>
            <small>{t(help, values)}</small>
          </span>
        </li>
      ))}
    </List>
  );
}

function PhoneDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="dialog-scrim" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={box}
        className="dialog wg-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wg-dialog-title"
        tabIndex={-1}
      >
        <h2 className="h2" id="wg-dialog-title">
          {title}
        </h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function AllowContent({
  busy,
  error,
  onAllow,
  onClose,
}: {
  busy: boolean;
  error: string | null;
  onAllow: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Rows rows={allowRows} values={{}} />
      {error ? (
        <p className="help err" role="alert">
          {error}
        </p>
      ) : null}
      <div className="dialog-actions wg-dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          {t("widget.phone.allow.no")}
        </button>
        <button type="button" className="btn p" disabled={busy} aria-busy={busy} onClick={onAllow}>
          {t("widget.phone.allow.yes")}
        </button>
      </div>
    </>
  );
}

export function StepsContent({
  title,
  app,
  phones,
  onClose,
}: {
  title: string;
  app: string;
  phones: readonly PhonePlatform[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  const shown: readonly PhonePlatform[] = phones.length > 0 ? phones : ["ios", "android"];
  return (
    <>
      {phones.length === 0 ? <Rows rows={[openRow]} values={{ app }} ordered /> : null}
      {shown.map((platform) => (
        <section key={platform} aria-label={platformNames[platform]}>
          {shown.length > 1 ? <h3 className="wg-steps-on">{platformNames[platform]}</h3> : null}
          <Rows rows={stepsOn(platform)} values={{ app, title }} ordered />
        </section>
      ))}
      <div className="dialog-actions wg-dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          {t("common.close")}
        </button>
      </div>
    </>
  );
}

export function AllowDialog({
  source,
  ...rest
}: {
  source: string;
  busy: boolean;
  error: string | null;
  onAllow: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <PhoneDialog title={t("widget.phone.allow", { source })} onClose={rest.onClose}>
      <AllowContent {...rest} />
    </PhoneDialog>
  );
}

export function StepsDialog(props: {
  title: string;
  app: string;
  phones: readonly PhonePlatform[];
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <PhoneDialog title={t("widget.phone.steps")} onClose={props.onClose}>
      <StepsContent {...props} />
    </PhoneDialog>
  );
}
