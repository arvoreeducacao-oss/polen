import { XIcon } from "@phosphor-icons/react";
import { CursorTextIcon } from "../../../components/icons.tsx";
import type { MessageSelection } from "@polen/shared";
import { useI18n } from "../../../lib/i18n.tsx";

export function SelectionChip({ selection, onClear }: { selection: MessageSelection; onClear: () => void }) {
  const { t } = useI18n();
  return (
    <div className="selection-chip" role="status">
      <CursorTextIcon size={14} className="accent" />
      <span className="selection-chip-text">
        {t("work.editable.selection", { label: selection.label, title: selection.title })}
      </span>
      <button
        type="button"
        className="ib selection-chip-clear"
        aria-label={t("work.editable.clearSelection")}
        title={t("work.editable.clearSelection")}
        onClick={onClear}
      >
        <XIcon size={13} />
      </button>
    </div>
  );
}
