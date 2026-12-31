import { useState } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useRestoreArtifact } from "../../screens/files/file-state.ts";
import type { EditableDraft } from "../../screens/work/editable/use-editable-draft.ts";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { AskPill, DockNote, PresentButton } from "./dock-parts.tsx";

export function OldLocalDock({
  artifactId,
  version,
  onLatest,
}: {
  artifactId: string;
  version: number;
  onLatest: () => void;
}) {
  const { t } = useI18n();
  const { restoring, failed, restore } = useRestoreArtifact(artifactId, onLatest);
  const restoreIt = async () => {
    feel("tap");
    if (await restore(version)) {
      feel("done");
      showToast({ text: t("phoneScreens.item.restored", { number: version }) });
    } else feel("wrong");
  };
  return (
    <>
      <DockNote>
        {t("drive.versions.viewing", { number: version })} {t("phoneScreens.item.restoreMine")}
      </DockNote>
      {failed ? <DockNote wrong>{t("files.page.restoreFailed")}</DockNote> : null}
      <div className="ph-item-acts">
        <button
          type="button"
          className="ph-bt ph-glass"
          onClick={() => {
            feel("tap");
            onLatest();
          }}
        >
          {t("drive.versions.backToCurrent")}
        </button>
        <button type="button" className="ph-bt go wide" disabled={restoring !== null} onClick={() => void restoreIt()}>
          {t("phoneScreens.item.restore")}
        </button>
      </div>
    </>
  );
}

export function ConflictDock({ draft }: { draft: Pick<EditableDraft, "keepMine" | "takeLatest"> }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const settle = async (run: () => Promise<void>) => {
    feel("tap");
    setState("busy");
    try {
      await run();
      feel("done");
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <>
      <DockNote>
        {t("work.editable.conflict.title")}. {t("work.editable.conflict.text")}
      </DockNote>
      {state === "failed" ? <DockNote wrong>{t("common.somethingWrong")}</DockNote> : null}
      <div className="ph-item-acts">
        <button
          type="button"
          className="ph-bt ph-glass wide"
          disabled={state === "busy"}
          onClick={() => void settle(draft.takeLatest)}
        >
          {t("work.editable.conflict.takeLatest")}
        </button>
        <button
          type="button"
          className="ph-bt go wide"
          disabled={state === "busy"}
          onClick={() => void settle(draft.keepMine)}
        >
          {t("work.editable.conflict.keepMine")}
        </button>
      </div>
    </>
  );
}

export function AskLocalDock({
  label,
  isVideo = false,
  slides = false,
  onAsk,
  onPresent = null,
}: {
  label: MessageKey;
  isVideo?: boolean;
  slides?: boolean;
  onAsk: (() => Promise<void> | void) | null;
  onPresent?: (() => void) | null;
}) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  return (
    <div className="ph-item-acts">
      {onAsk ? (
        <AskPill
          label={t(label)}
          busy={leaving}
          onAsk={() => {
            setLeaving(true);
            void Promise.resolve(onAsk()).finally(() => setLeaving(false));
          }}
        />
      ) : null}
      {onPresent ? <PresentButton isVideo={isVideo} slides={slides} alone={!onAsk} onPresent={onPresent} /> : null}
    </div>
  );
}
