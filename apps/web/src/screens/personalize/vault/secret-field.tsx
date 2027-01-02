import { EyeIcon, EyeSlashIcon, LockSimpleIcon } from "../../../components/icons.tsx";
import { useState } from "react";
import { maxSecretValueLength } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";

export function SecretField({
  id,
  value,
  onChange,
  onSubmit,
  placeholder,
  label,
  disabled = false,
  autoFocus = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  label: string;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  return (
    <div className="field secret-field" data-el="secret-field">
      <LockSimpleIcon size={16} className="secret-field-lock" aria-hidden="true" />
      <input
        id={id}
        type={shown ? "text" : "password"}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        maxLength={maxSecretValueLength}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onSubmit();
          }
        }}
      />
      <button
        type="button"
        className="ib secret-field-eye"
        aria-label={shown ? t("vault.hide") : t("vault.show")}
        aria-pressed={shown}
        aria-controls={id}
        onClick={() => setShown((current) => !current)}
      >
        {shown ? <EyeSlashIcon size={17} aria-hidden="true" /> : <EyeIcon size={17} aria-hidden="true" />}
      </button>
    </div>
  );
}
