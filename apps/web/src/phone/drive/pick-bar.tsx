import { XIcon, type Icon } from "@phosphor-icons/react";
import { useState } from "react";
import type { DriveItem } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { giveFile, needsNewTap } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { itemRights } from "../../screens/drive/item-rights.ts";
import { DownloadSimpleIcon, FolderIcon, TrashIcon } from "../../components/icons.tsx";
import { RoomButton } from "../room.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import type { DriveActions } from "./drive-actions.tsx";
import { driveOriginal, givesOriginals } from "./originals.ts";
import type { Picking } from "./use-picking.ts";

export function PickTop({ picking, all }: { picking: Picking; all: readonly DriveItem[] }) {
  const { t, plural } = useI18n();
  const { items, pick, stop } = picking;
  const full = all.length > 0 && items.length === all.length;
  return (
    <div className="ph-pick-top">
      <RoomButton
        label={t("phoneScreens.drive.pickStop")}
        onClick={() => {
          feel("tap");
          stop();
        }}
      >
        <XIcon size={20} weight="bold" aria-hidden="true" />
      </RoomButton>
      <p className="ph-pick-count ph-glass ph-cut" role="status">
        {plural("phoneScreens.drive.picked", items.length)}
      </p>
      <button
        type="button"
        className="ph-pick-all ph-glass"
        onClick={() => {
          feel("pick");
          pick(full ? [] : all);
        }}
      >
        {t(full ? "phoneScreens.drive.pickNone" : "phoneScreens.drive.pickAll")}
      </button>
    </div>
  );
}

function PickAction({
  icon: ActionIcon,
  label,
  items,
  busy,
  fits,
  refused,
  onRun,
}: {
  icon: Icon;
  label: string;
  items: readonly DriveItem[];
  busy: boolean;
  fits: (item: DriveItem) => boolean;
  refused: MessageKey;
  onRun: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="ph-dst"
      disabled={busy || items.length === 0}
      onClick={() => {
        const other = items.find((item) => !fits(item));
        if (other) return refuse(t(refused, { title: other.title }));
        feel("tap");
        onRun();
      }}
    >
      <ActionIcon size={24} weight="bold" aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

function refuse(text: string): void {
  feel("wrong");
  showToast({ text });
}

export function PickBar({ picking, actions }: { picking: Picking; actions: DriveActions }) {
  const { t } = useI18n();
  const { items, stop } = picking;
  const [busy, setBusy] = useState(false);
  const shared = { items, busy };

  const give = async (files: File[]) => {
    const given = await giveFile(...files);
    if (given === "failed") return refuse(t("drive.item.downloadFailed"));
    if (given === "dismissed") return;
    feel("done");
    stop();
  };
  const download = async () => {
    setBusy(true);
    try {
      const files = await Promise.all(items.map(driveOriginal));
      if (needsNewTap(...files))
        showToast({
          text: t("phoneScreens.drive.filesReady"),
          action: { label: t("phoneScreens.drive.filesOpen"), run: () => void give(files) },
        });
      else await give(files);
    } catch {
      refuse(t("drive.item.downloadFailed"));
    } finally {
      setBusy(false);
    }
  };
  const trash = async () => {
    setBusy(true);
    const gone = await actions.trash(items);
    setBusy(false);
    if (gone) stop();
  };

  return (
    <div className="ph-dock ph-pick-dock" role="toolbar" aria-label={t("phoneScreens.drive.pickBar")}>
      <div className="ph-cap ph-glass" aria-busy={busy}>
        <PickAction
          {...shared}
          icon={FolderIcon}
          label={t("phoneScreens.drive.pickMove")}
          fits={(item) => itemRights(item).move}
          refused="phoneScreens.drive.cantMove"
          onRun={() => actions.start({ kind: "move", items, onMoved: stop })}
        />
        {givesOriginals() ? (
          <PickAction
            {...shared}
            icon={DownloadSimpleIcon}
            label={t("files.download")}
            fits={(item) => item.kind === "file"}
            refused="phoneScreens.drive.cantDownload"
            onRun={() => void download()}
          />
        ) : null}
        <PickAction
          {...shared}
          icon={TrashIcon}
          label={t("drive.trash.title")}
          fits={(item) => itemRights(item).trash}
          refused="phoneScreens.drive.cantTrash"
          onRun={() => void trash()}
        />
      </div>
    </div>
  );
}
