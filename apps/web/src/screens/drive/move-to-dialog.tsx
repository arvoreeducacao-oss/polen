import { WarningCircleIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { DriveItem } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys } from "./api.ts";
import { DriveDialog } from "./drive-dialogs.tsx";
import { KindIcon, kindLabel } from "./drive-list.tsx";
import { FolderPicker, type FolderDestination } from "./folder-picker.tsx";
import { moveEffects } from "./move-effects.ts";

function MoveEffect({ destination }: { destination: FolderDestination }) {
  const words = useI18n();
  return (
    <div className="drive-move-effects" role="status">
      {moveEffects(destination, words).map(({ key, icon: EffectIcon, title, detail }) => (
        <div key={key} className="drive-move-effect">
          <span className="drive-move-effect-icon" aria-hidden="true">
            <EffectIcon size={16} />
          </span>
          <span>
            <span className="drive-move-effect-title">{title}</span>
            {detail ? <span className="sub2">{detail}</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

function DriveMoveToDialog({ open, item, onClose }: { open: boolean; item: DriveItem; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const cancel = useRef<HTMLButtonElement>(null);
  const [destination, setDestination] = useState<FolderDestination | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<"failed" | "held" | null>(null);

  const move = async () => {
    if (!destination || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await driveApi.move([item.id], destination.id, true);
      void client.invalidateQueries({ queryKey: driveKeys.all });
      onClose();
    } catch (error) {
      setFailure(error instanceof ApiError && error.code === "held" ? "held" : "failed");
      setBusy(false);
    }
  };

  return (
    <DriveDialog open={open} onClose={onClose} title={t("drive.moveTo.title")} initialFocus={cancel}>
      <div className="drive-save-body">
        <div className="drive-save-card">
          <span className={`drive-kind ${item.kind}${item.teamFolder ? " team" : ""}`} aria-hidden="true">
            <KindIcon item={item} />
          </span>
          <span>
            <span className="drive-save-title">{item.title}</span>
            <span className="sub2">{t(kindLabel[item.kind])}</span>
          </span>
        </div>
        <div className="lbl drive-save-label">{t("drive.save.folder")}</div>
        <FolderPicker
          chosen={destination}
          onChoose={setDestination}
          current={item.parentId}
          hidden={item.kind === "folder" ? item.id : null}
        />
        {destination ? <MoveEffect destination={destination} /> : null}
        {failure ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(failure === "held" ? "drive.moveHeld" : "drive.moveFailed")}
          </p>
        ) : null}
      </div>
      <div className="dialog-actions">
        <span className="sp" />
        <button ref={cancel} type="button" className="btn g" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button type="button" className="btn p" disabled={!destination || busy} onClick={() => void move()}>
          {destination ? t("drive.moveTo.submit", { folder: destination.title }) : t("drive.moveTo.pick")}
        </button>
      </div>
    </DriveDialog>
  );
}

export function useDriveMoveTo() {
  const [state, setState] = useState<{ open: boolean; session: number; item: DriveItem | null }>({
    open: false,
    session: 0,
    item: null,
  });
  return {
    start: (item: DriveItem) => setState((current) => ({ open: true, session: current.session + 1, item })),
    dialog: state.item ? (
      <DriveMoveToDialog
        key={state.session}
        open={state.open}
        item={state.item}
        onClose={() => setState((current) => ({ ...current, open: false }))}
      />
    ) : null,
  };
}
