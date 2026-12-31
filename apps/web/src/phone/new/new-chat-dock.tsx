import { useState } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { FolderPill, WhoWorksPicker } from "../../screens/code/folder-attach.tsx";
import type { NewChat } from "../../screens/home/use-new-chat.ts";
import { AddFolderDialog } from "../add-folder-dialog.tsx";
import type { ProjectOption } from "../composer/add-sheet.tsx";
import { PhoneComposer } from "../composer/phone-composer.tsx";

export function NewChatDock({
  chat,
  project,
  placeholder,
  autoFocus = false,
}: {
  chat: NewChat;
  project?: ProjectOption;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const { work, incognito } = chat;
  const [addingFolder, setAddingFolder] = useState(false);
  return (
    <>
      {chat.moved ? (
        <p className="ph-dock-note" role="status">
          {t(chat.moved.reason === "limited" ? "home.modelMoved.limited" : "home.modelMoved.unavailable", {
            model: chat.moved.label,
          })}
        </p>
      ) : null}
      {chat.codeError ? (
        <p className="ph-dock-note wrong" role="alert">
          {t(`code.error.${chat.codeError}` as MessageKey)}
        </p>
      ) : null}
      {chat.loadingModels ? (
        <div className="ph-box ph-box-loading" role="status" aria-label={t("common.loading")}>
          <span className="skeleton" />
        </div>
      ) : (
        <PhoneComposer
          autoFocus={autoFocus}
          placeholder={placeholder}
          picker={chat.picker}
          onPickerChange={chat.setPicker}
          onSubmit={chat.submit}
          insert={chat.insert}
          opening={chat.opening}
          shared={chat.shared}
          hideTools={work.folder !== null}
          hidePicker={work.folder !== null}
          ready={work.folder ? Boolean(work.model) : undefined}
          project={project}
          folder={incognito ? undefined : { onPick: chat.pickFolder, onAdd: () => setAddingFolder(true) }}
          leading={
            work.folder ? (
              <>
                <FolderPill
                  folder={work.folder}
                  baseBranch={work.baseBranch}
                  onBranch={work.setBaseBranch}
                  onRemove={work.clear}
                  side="top"
                />
                <WhoWorksPicker work={work} placement="up" />
              </>
            ) : null
          }
        />
      )}
      {addingFolder ? <AddFolderDialog onAdded={work.pick} onClose={() => setAddingFolder(false)} /> : null}
    </>
  );
}
