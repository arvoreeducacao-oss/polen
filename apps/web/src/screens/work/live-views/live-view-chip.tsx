import { XIcon } from "@phosphor-icons/react";
import { CursorClickIcon } from "../../../components/icons.tsx";
import { useI18n } from "../../../lib/i18n.tsx";

export function LiveViewStateChip({ label, onClear }: { label: string; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="selection-chip" role="status">
      <CursorClickIcon size={14} className="accent" />
      <span className="selection-chip-text">{t("liveView.onScreen", { label })}</span>
      <button
        type="button"
        className="ib selection-chip-clear"
        aria-label={t("liveView.clearState")}
        title={t("liveView.clearState")}
        onClick={onClear}
      >
        <XIcon size={13} />
      </button>
    </div>
  );
}

export function LiveViewStateTag({ label }: { label: string }) {
  const { t } = useI18n();
  return (
    <span className="att selection-att live-view-att">
      <CursorClickIcon size={16} />
      <span className="name">{t("liveView.onScreen", { label })}</span>
    </span>
  );
}
