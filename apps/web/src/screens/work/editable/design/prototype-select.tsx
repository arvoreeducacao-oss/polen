import { CaretDownIcon, CheckIcon } from "@phosphor-icons/react";
import { BrowserIcon } from "../../../../components/icons.tsx";
import { useEffect, useRef } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { usePopover } from "../../shared/hooks.ts";
import { DeviceIcon } from "./device-icon.tsx";
import type { PrototypeChoice } from "./prototypes.ts";

function prototypeDetail(choice: PrototypeChoice, t: ReturnType<typeof useI18n>["t"]): string | null {
  if (choice.kind === "page" || !choice.detail) return null;
  return "device" in choice.detail ? t(`design.device.${choice.detail.device}`) : choice.detail.frame;
}

function PrototypeIcon({ choice }: { choice: PrototypeChoice }) {
  return choice.kind === "flow" ? <DeviceIcon device={choice.device} size={15} /> : <BrowserIcon size={15} />;
}

export function usePrototypeName(): (choice: PrototypeChoice) => string {
  const { t } = useI18n();
  return (choice) => [choice.name, prototypeDetail(choice, t)].filter(Boolean).join(" · ");
}

export function PrototypeSelect({
  choices,
  value,
  onChoose,
}: {
  choices: readonly PrototypeChoice[];
  value: PrototypeChoice | null;
  onChoose: (choice: PrototypeChoice) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const nameOf = usePrototypeName();
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) active.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  if (choices.length < 2 || !value) return null;
  return (
    <div
      className="pop-anchor design-prototype"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        className="design-prototype-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("design.prototype.active", { name: nameOf(value) })}
        title={nameOf(value)}
        onClick={() => setOpen((current) => !current)}
      >
        <PrototypeIcon choice={value} />
        <span className="design-prototype-name">{value.name}</span>
        <CaretDownIcon size={12} weight="bold" />
      </button>
      {open ? (
        <div className="pop design-prototype-menu" role="menu" aria-label={t("design.prototype.list")}>
          {choices.map((choice) => {
            const on = choice.id === value.id;
            const detail = prototypeDetail(choice, t);
            return (
              <button
                key={choice.id}
                ref={on ? active : undefined}
                type="button"
                className={`menu-row${on ? " on" : ""}`}
                role="menuitemradio"
                aria-checked={on}
                title={nameOf(choice)}
                onClick={() => {
                  setOpen(false);
                  onChoose(choice);
                }}
              >
                <PrototypeIcon choice={choice} />
                <span className="design-prototype-text">
                  <span className="menu-title">{choice.name}</span>
                  {detail ? <span className="design-prototype-detail">{detail}</span> : null}
                </span>
                {on ? <CheckIcon size={14} weight="bold" className="design-prototype-check" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
