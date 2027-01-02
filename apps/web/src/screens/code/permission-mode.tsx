import { CheckIcon } from "@phosphor-icons/react";
import { ShieldCheckIcon } from "../../components/icons.tsx";
import type { PermissionMode } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { ChipMenu } from "./menu.tsx";

const modes: PermissionMode[] = ["ask", "edits", "auto"];

export function PermissionModeMenu({
  value,
  onChange,
  className = "chip",
  disabled = false,
  side = "bottom",
  align = "left",
}: {
  value: PermissionMode;
  onChange: (mode: PermissionMode) => void;
  className?: string;
  disabled?: boolean;
  side?: "top" | "bottom";
  align?: "left" | "right";
}) {
  const { t } = useI18n();
  return (
    <ChipMenu
      icon={<ShieldCheckIcon size={16} />}
      label={<span className="code-mode-label">{t(`code.mode.${value}` as MessageKey)}</span>}
      className={className}
      width={320}
      disabled={disabled}
      side={side}
      align={align}
    >
      {(close) =>
        modes.map((mode) => (
          <button
            key={mode}
            type="button"
            role="menuitemradio"
            aria-checked={mode === value}
            className="menu-row"
            style={{ alignItems: "flex-start" }}
            onClick={() => {
              onChange(mode);
              close();
            }}
          >
            <div style={{ flex: 1, textAlign: "left" }}>
              <div>{t(`code.mode.${mode}` as MessageKey)}</div>
              <div className="faint code-menu-help">{t(`code.mode.${mode}.help` as MessageKey)}</div>
            </div>
            {mode === value ? <CheckIcon size={14} className="accent" style={{ marginTop: 3 }} /> : null}
          </button>
        ))
      }
    </ChipMenu>
  );
}
