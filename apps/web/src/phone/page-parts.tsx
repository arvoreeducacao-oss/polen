import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useI18n } from "../lib/i18n.tsx";

export function PageSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="ph-find ph-page-find">
      <MagnifyingGlassIcon size={20} weight="bold" aria-hidden="true" />
      <input
        type="search"
        enterKeyHint="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function PageFailure({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="ph-page-note" role="alert">
      <p>{text}</p>
      <button type="button" className="ph-bt" onClick={onRetry}>
        {t("common.retry")}
      </button>
    </div>
  );
}
