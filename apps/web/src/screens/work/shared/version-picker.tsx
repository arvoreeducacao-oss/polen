import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { useEffect } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { Floating } from "../../../components/floating.tsx";
import type { VersionNames } from "../../drive/edit-in-polen.tsx";
import { usePopover } from "./hooks.ts";

export function VersionPicker({
  current,
  versions,
  names,
  onPick,
  openRequested = false,
  onOpened,
  inline = false,
}: {
  current: number;
  versions: { version: number; createdAt: string }[];
  names: VersionNames | null;
  onPick: (version: number) => void;
  openRequested?: boolean;
  onOpened?: () => void;
  inline?: boolean;
}) {
  const { t, relativeTime, locale } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const latest = versions[0]?.version ?? current;

  useEffect(() => {
    if (!openRequested || versions.length === 0) return;
    setOpen(true);
    onOpened?.();
  }, [openRequested, versions.length, setOpen, onOpened]);
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={inline ? "panel-version" : "chip"}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("work.artifact.versions")}
        title={t("work.artifact.versions")}
        onClick={() => setOpen((value) => !value)}
      >
        {inline
          ? names
            ? names.long(current).toLocaleLowerCase(locale)
            : t("work.panel.versionLabel", { version: current })
          : names
            ? names.short(current)
            : t("work.artifact.versionShort", { version: current })}
        <CaretDownIcon size={12} weight="bold" />
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="start"
          className="pop artifact-menu"
          role="menu"
          style={{ width: 220 }}
        >
          {versions.map((item) => (
            <button
              key={item.version}
              className={`menu-row${item.version === current ? " on" : ""}`}
              role="menuitemradio"
              aria-checked={item.version === current}
              onClick={() => {
                onPick(item.version);
                setOpen(false);
              }}
            >
              {item.version === current ? <CheckIcon size={14} className="menu-check" /> : null}
              {names ? names.long(item.version) : t("work.artifact.version", { version: item.version })}
              <span className="sp" />
              <span className="faint" style={{ fontSize: 12 }}>
                {item.version === latest ? t("work.artifact.latest") : relativeTime(item.createdAt)}
              </span>
            </button>
          ))}
          {names ? <p className="drive-version-note">{names.footer}</p> : null}
        </Floating>
      ) : null}
    </div>
  );
}
