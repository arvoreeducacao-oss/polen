import { CheckIcon, PlusIcon } from "@phosphor-icons/react";
import { LockSimpleIcon } from "./icons.tsx";
import { useId, type ReactNode } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { HelpTip } from "./help-tip.tsx";

export function SettingSection({
  title,
  help,
  actions,
  children,
}: {
  title?: string;
  help?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const titleId = useId();
  return (
    <section className="set-section" aria-labelledby={title ? titleId : undefined}>
      {title ? (
        <div className="set-section-head">
          <h2 className="h2" id={titleId}>
            {title}
          </h2>
          {help ? <HelpTip label={t("common.helpAbout", { topic: title })}>{help}</HelpTip> : null}
          <span className="sp" />
          {actions}
        </div>
      ) : null}
      <div className="card set-list">{children}</div>
    </section>
  );
}

export function SettingRow({
  id,
  className,
  label,
  labelFor,
  hint,
  more,
  badge,
  control,
  children,
}: {
  id?: string;
  className?: string;
  label: string;
  labelFor?: string;
  hint?: string;
  more?: ReactNode;
  badge?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div id={id} className={className ? `set-row ${className}` : "set-row"}>
      <div className="set-text">
        <div className="set-label">
          {labelFor ? <label htmlFor={labelFor}>{label}</label> : <span>{label}</span>}
          {more ? <HelpTip label={t("common.helpAbout", { topic: label })}>{more}</HelpTip> : null}
          {badge}
        </div>
        {hint ? <div className="set-hint">{hint}</div> : null}
        {children}
      </div>
      {control ? <div className="set-control">{control}</div> : null}
    </div>
  );
}

export function SettingSwitch({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="tog"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export type SettingOption<T extends string> = { value: T; label: string };

export function SettingOptions<T extends string>({
  label,
  options,
  selected,
  disabled = false,
  keepOne = false,
  onToggle,
}: {
  label: string;
  options: SettingOption<T>[];
  selected: readonly T[];
  disabled?: boolean;
  keepOne?: boolean;
  onToggle: (value: T) => void;
}) {
  return (
    <div className="set-options" role="group" aria-label={label}>
      {options.map((option) => {
        const on = selected.includes(option.value);
        const lastOne = keepOne && on && selected.length === 1;
        return (
          <button
            key={option.value}
            type="button"
            className={`set-option${on ? " on" : ""}`}
            aria-pressed={on}
            disabled={disabled || lastOne}
            onClick={() => onToggle(option.value)}
          >
            {on ? <CheckIcon size={13} weight="bold" /> : <PlusIcon size={13} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SettingLocked({ label }: { label: string }) {
  return (
    <span className="set-locked" role="img" aria-label={label} tabIndex={0} data-tip={label}>
      <LockSimpleIcon size={15} />
    </span>
  );
}
