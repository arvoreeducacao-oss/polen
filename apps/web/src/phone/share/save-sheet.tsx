import { CheckIcon, type Icon } from "@phosphor-icons/react";
import { EyeIcon, LockSimpleIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys } from "../../screens/drive/api.ts";
import type { FolderDestination } from "../../screens/drive/folder-picker.tsx";
import { moveEffects } from "../../screens/drive/move-effects.ts";
import { movesHelp, saveFailure, type SaveTarget } from "../../screens/drive/save-dialog.tsx";
import { FolderSheet } from "../drive/folder-sheet.tsx";
import { SwitchRow } from "../rows.tsx";
import "../drive/drive.css";

type Fact = { key: string; icon: Icon; text: string };

function Facts({ facts }: { facts: readonly Fact[] }) {
  return (
    <ul className="ph-effects">
      {facts.map(({ key, icon: FactIcon, text }) => (
        <li key={key}>
          <FactIcon size={18} weight="bold" aria-hidden="true" />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

export function SaveSheet({
  target,
  onSaved,
  onClose,
}: {
  target: SaveTarget;
  onSaved: (item: DriveItem, destination: FolderDestination) => void;
  onClose: () => void;
}) {
  const words = useI18n();
  const { t } = words;
  const client = useQueryClient();
  const [withFiles, setWithFiles] = useState(true);
  const attachments = target.attachments ?? [];
  const isChat = target.kind === "conversation";

  const effects = (destination: FolderDestination): Fact[] => [
    ...(destination.folder
      ? moveEffects(destination, words).map(({ key, icon, title, detail }) => ({
          key,
          icon,
          text: detail ? `${title} · ${detail}` : title,
        }))
      : [{ key: "mine", icon: LockSimpleIcon, text: t("drive.save.accessMine") }]),
    ...(isChat ? [{ key: "reads", icon: EyeIcon, text: t("drive.save.readOnly") }] : []),
  ];

  return (
    <FolderSheet
      title={t("drive.save.title")}
      sub={target.title}
      hidden={[]}
      first={{ id: null, title: t("files.place.mine"), folder: null }}
      before={
        <>
          {isChat ? (
            <div role="group" aria-label={t("drive.save.whatGoesIn")}>
              <p className="ph-page-group">{t("drive.save.whatGoesIn")}</p>
              <Facts
                facts={[
                  { key: "messages", icon: CheckIcon, text: t("drive.save.messagesAndAnswers") },
                  { key: "tools", icon: LockSimpleIcon, text: t("drive.save.toolDetails") },
                ]}
              />
              {attachments.length > 0 ? (
                <SwitchRow
                  label={t("drive.save.attachedFiles")}
                  line={attachments.join(", ")}
                  on={withFiles}
                  onChange={() => setWithFiles((current) => !current)}
                />
              ) : null}
            </div>
          ) : null}
          <p className="ph-page-foot ph-save-moves">{t(movesHelp[target.kind])}</p>
        </>
      }
      effect={(destination) => <Facts facts={effects(destination)} />}
      failure={saveFailure}
      onSubmit={async (destination) => {
        const saved = await driveApi.save({
          kind: target.kind,
          id: target.id,
          parentId: destination.id,
          includeAttachments: withFiles,
        });
        void client.invalidateQueries({ queryKey: driveKeys.all });
        onSaved(saved.item, destination);
      }}
      onClose={onClose}
    />
  );
}
