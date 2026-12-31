import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { useBackCloses } from "./back-guard.tsx";
import { useLeave } from "./leave.ts";
import { Sheet } from "./sheet.tsx";

function LeaveQuestion({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const { t } = useI18n();
  return (
    <Sheet title={t("phoneScreens.unsaved.leave")} onClose={onStay}>
      {(close) => (
        <>
          <p className="ph-page-note">{t("phoneScreens.unsaved.leaveHelp")}</p>
          <div className="ph-pair">
            <button type="button" className="ph-bt wide" data-first-focus onClick={close}>
              {t("phoneScreens.unsaved.keepWriting")}
            </button>
            <button type="button" className="ph-bt danger wide" onClick={onLeave}>
              {t("phoneScreens.unsaved.discard")}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

export function useUnsaved(
  changed: boolean,
  parent: string,
): { leave: () => void; finish: () => void; question: ReactNode } {
  const go = useLeave(parent);
  const [state, setState] = useState<"writing" | "asking" | "leaving">("writing");
  const ask = useCallback(() => setState("asking"), []);
  const finish = useCallback(() => setState("leaving"), []);
  useBackCloses(changed && state === "writing", ask);
  useEffect(() => {
    if (state === "leaving") go();
  }, [state, go]);
  return {
    leave: changed ? ask : go,
    finish,
    question: state === "asking" ? <LeaveQuestion onStay={() => setState("writing")} onLeave={finish} /> : null,
  };
}
