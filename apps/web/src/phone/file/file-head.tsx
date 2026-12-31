import { XIcon } from "@phosphor-icons/react";
import { useI18n } from "../../lib/i18n.tsx";
import type { PanelHeadProps } from "../../screens/work/shared/panel-place.ts";
import { WritingDone } from "../item/writing-top.tsx";
import { feel } from "../touch.ts";
import { useWriting } from "../writing.ts";
import { useFileSheet } from "./file-handle.ts";

export function FileHead({ title, sub, status, closeLabel }: PanelHeadProps) {
  const { t } = useI18n();
  const { stop, turn, close, drag } = useFileSheet();
  const writing = useWriting();
  return (
    <div className="ph-file-head" {...drag}>
      <button
        type="button"
        className="ph-grab-bar"
        aria-expanded={stop === "full"}
        aria-label={t("phoneScreens.file.whole")}
        onClick={turn}
      >
        <span className="ph-grab" aria-hidden="true" />
      </button>
      <div className="ph-sheet-title">
        <span className="ph-grow">
          <h2 className="ph-two">{title}</h2>
          {sub ? <span className="ph-sheet-sub ph-file-sub">{sub}</span> : null}
        </span>
        {status}
        {writing ? (
          <WritingDone writing={writing} />
        ) : (
          <button
            type="button"
            className="ph-hit"
            aria-label={closeLabel}
            onClick={() => {
              feel("tap");
              close();
            }}
          >
            <span className="ph-round">
              <XIcon size={18} weight="bold" aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
