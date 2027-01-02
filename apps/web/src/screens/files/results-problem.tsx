import { WarningCircleIcon } from "../../components/icons.tsx";
import { useI18n } from "../../lib/i18n.tsx";

export function ResultsProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="files-results-problem" role="alert">
      <WarningCircleIcon size={15} aria-hidden="true" />
      <span>{text}</span>
      <button type="button" className="btn sm" onClick={onRetry}>
        {t("common.retry")}
      </button>
    </div>
  );
}
