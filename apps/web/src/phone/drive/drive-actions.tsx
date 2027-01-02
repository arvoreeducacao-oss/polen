import { ArrowBendUpRightIcon } from "@phosphor-icons/react";
import { LinkIcon, PencilSimpleIcon, TrashIcon, UsersIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { maxDrivePins, maxDriveTitleLength, type DriveItem } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys, useDriveStatus } from "../../screens/drive/api.ts";
import { itemRights } from "../../screens/drive/item-rights.ts";
import { moveEffects } from "../../screens/drive/move-effects.ts";
import { shareableDriveUrl } from "../../screens/drive/share-link.ts";
import { usePinToggle } from "../../screens/drive/shortcuts.ts";
import type { LibraryItem } from "../../screens/files/library.ts";
import { driveTarget } from "../../screens/files/library-item.tsx";
import { useCompanyAccount } from "../../screens/welcome/account.ts";
import { artifactApi, artifactKeys } from "../../screens/work/artifacts/api.ts";
import { projectApi, projectKeys } from "../../screens/work/projects/api.ts";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { ProjectPage } from "../composer/add-pages.tsx";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { NameForm } from "../name-form.tsx";
import { SaveSheet } from "../share/save-sheet.tsx";
import { ShareSheet } from "../share/share-sheet.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { FileSheet } from "./file-sheet.tsx";
import type { PhoneFile } from "./files.ts";
import { FolderSheet } from "./folder-sheet.tsx";

export type DriveStep =
  | { kind: "file"; file: PhoneFile }
  | { kind: "rename" | "share"; item: DriveItem }
  | { kind: "move"; items: DriveItem[]; onMoved?: () => void }
  | { kind: "save" | "project"; local: LibraryItem }
  | { kind: "delete"; local: LibraryItem; onGone?: () => void };

function commonParent(items: readonly DriveItem[]): string | null | undefined {
  const first = items[0]?.parentId;
  return items.every((item) => item.parentId === first) ? first : undefined;
}

export type DriveActions = {
  start: (step: DriveStep) => void;
  canPin: boolean;
  isPinned: (itemId: string) => boolean;
  pin: (target: Pick<PhoneFile, "itemId" | "title">, on: boolean) => void;
  copyLink: (item: Pick<DriveItem, "id" | "kind">) => Promise<void>;
  trash: (items: readonly DriveItem[]) => Promise<boolean>;
  folderEntries: (folder: DriveItem, onGone?: () => void) => ItemMenuEntry[];
  sheets: ReactNode;
};

export function useDriveActions(): DriveActions {
  const words = useI18n();
  const { t, plural } = words;
  const client = useQueryClient();
  const ready = useDriveStatus().data?.state === "ready";
  const account = useCompanyAccount(ready);
  const pins = usePinToggle();
  const [step, setStep] = useState<DriveStep | null>(null);
  const close = useCallback(() => setStep(null), []);
  const refresh = () => void client.invalidateQueries({ queryKey: driveKeys.all });
  const wrong = (text: string) => {
    feel("wrong");
    showToast({ text });
  };

  const bringBack = async (ids: string[]) => {
    const results = await Promise.allSettled(ids.map((id) => driveApi.restoreFromTrash(id)));
    refresh();
    if (results.some((result) => result.status === "rejected")) wrong(t("phoneScreens.drive.undoFailed"));
    else feel("done");
  };

  const trash = async (items: readonly DriveItem[]) => {
    const ids = items.map((item) => item.id);
    try {
      const { trashed } = await driveApi.moveToTrash(ids);
      feel("done");
      showToast({
        text: plural("drive.trash.moved", trashed),
        action: { label: t("phoneScreens.undo"), run: () => void bringBack(ids) },
      });
      refresh();
      return true;
    } catch (error) {
      wrong(t(error instanceof ApiError && error.code === "held" ? "drive.trash.held" : "drive.trash.failed"));
      return false;
    }
  };

  const canPin = ready && pins.ready;
  const pin: DriveActions["pin"] = (file, on) => {
    if (!file.itemId) return;
    feel("pick");
    pins.toggle.mutate(
      { target: { itemId: file.itemId, title: file.title }, pin: on },
      {
        onSuccess: () => showToast({ text: t(on ? "phoneScreens.drive.pinned" : "phoneScreens.drive.unpinned") }),
        onError: (error) =>
          wrong(
            error instanceof ApiError && error.code === "too_many"
              ? t("drive.pin.tooMany", { count: maxDrivePins })
              : t("drive.pin.failed", { title: file.title }),
          ),
      },
    );
  };

  const copyLink = async (item: Pick<DriveItem, "id" | "kind">) => {
    try {
      await navigator.clipboard.writeText(shareableDriveUrl(item, account.data, window.location.origin));
      feel("pick");
      showToast({ text: t("phoneScreens.drive.linkCopied") });
    } catch {
      wrong(t("drive.share.copyFailed"));
    }
  };

  const folderEntries = (folder: DriveItem, onGone?: () => void): ItemMenuEntry[] => {
    const rights = itemRights(folder);
    return [
      ...(rights.share || folder.teamFolder
        ? [
            {
              id: "share",
              icon: UsersIcon,
              label: t(folder.teamFolder ? "drive.team.access" : "drive.share.button"),
              onSelect: () => setStep({ kind: "share", item: folder }),
            },
          ]
        : []),
      {
        id: "link",
        icon: LinkIcon,
        label: t("drive.share.copyLink"),
        onSelect: () => void copyLink(folder),
      },
      ...(rights.rename
        ? [
            {
              id: "rename",
              icon: PencilSimpleIcon,
              label: t("drive.rename"),
              onSelect: () => setStep({ kind: "rename", item: folder }),
            },
          ]
        : []),
      ...(rights.move
        ? [
            {
              id: "move",
              icon: ArrowBendUpRightIcon,
              label: t("drive.moveTo.menu"),
              onSelect: () => setStep({ kind: "move", items: [folder] }),
            },
          ]
        : []),
      ...(rights.trash
        ? [
            {
              id: "trash",
              icon: TrashIcon,
              label: t("drive.trash.move"),
              danger: true,
              apart: true,
              onSelect: () =>
                void trash([folder]).then((gone) => {
                  if (gone) onGone?.();
                }),
            },
          ]
        : []),
    ];
  };

  const effect = (destination: Parameters<typeof moveEffects>[0]) => (
    <ul className="ph-effects">
      {moveEffects(destination, words).map(({ key, icon: EffectIcon, title, detail }) => (
        <li key={key}>
          <EffectIcon size={18} weight="bold" aria-hidden="true" />
          <span>{detail ? `${title} · ${detail}` : title}</span>
        </li>
      ))}
    </ul>
  );

  const sheetOf = (current: DriveStep): ReactNode => {
    switch (current.kind) {
      case "file": {
        const { file } = current;
        return (
          <FileSheet
            file={file}
            pinned={file.itemId !== null && pins.isPinned(file.itemId)}
            canPin={canPin}
            onPin={(on) => pin(file, on)}
            onCopyLink={(item) => void copyLink(item)}
            onStep={setStep}
            onTrash={(item) => void trash([item])}
            onClose={close}
          />
        );
      }
      case "rename": {
        const { item } = current;
        return (
          <Sheet title={t("drive.rename")} onClose={close}>
            {(done) => (
              <NameForm
                label={t("drive.name")}
                initial={item.title}
                maxLength={maxDriveTitleLength}
                submit={t("common.save")}
                failed={t("drive.nameFailed")}
                onDone={done}
                onSave={async (title) => {
                  await driveApi.rename(item.id, title);
                  refresh();
                }}
              />
            )}
          </Sheet>
        );
      }
      case "share":
        return <ShareSheet item={current.item} onClose={close} />;
      case "move": {
        const { items, onMoved } = current;
        return (
          <FolderSheet
            title={t("drive.moveTo.title")}
            sub={items.length === 1 ? (items[0]?.title ?? "") : plural("phoneScreens.drive.items", items.length)}
            here={commonParent(items)}
            hidden={items.filter((item) => item.kind === "folder").map((item) => item.id)}
            effect={effect}
            failure={(code) => (code === "held" ? "drive.moveHeld" : "drive.moveFailed")}
            onSubmit={async ({ id, title }) => {
              await driveApi.move(
                items.map((item) => item.id),
                id,
                true,
              );
              refresh();
              onMoved?.();
              showToast({ text: plural("phoneScreens.drive.moved", items.length, { folder: title }) });
            }}
            onClose={close}
          />
        );
      }
      case "save": {
        const { local } = current;
        return (
          <SaveSheet
            target={driveTarget(local)}
            onSaved={(_, { title }) => showToast({ text: plural("phoneScreens.drive.moved", 1, { folder: title }) })}
            onClose={close}
          />
        );
      }
      case "project":
        return (
          <Sheet title={t("phoneScreens.drive.toProject")} sub={current.local.title} onClose={close}>
            {(done) => <LocalProject local={current.local} onDone={done} />}
          </Sheet>
        );
      case "delete": {
        return <DeleteLocal local={current.local} onGone={current.onGone} onClose={close} />;
      }
    }
  };

  return {
    start: setStep,
    canPin,
    isPinned: pins.isPinned,
    pin,
    copyLink,
    trash,
    folderEntries,
    sheets: step ? sheetOf(step) : null,
  };
}

function DeleteLocal({ local, onGone, onClose }: { local: LibraryItem; onGone?: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const removed = useRef(false);
  const closed = useRef(false);
  const settle = (stayed: boolean) => {
    if (stayed) onGone?.();
    void client.invalidateQueries({ queryKey: artifactKeys.all });
  };
  return (
    <Sheet
      title={t("files.deleteTitle", { title: local.title })}
      sub={t("files.deleteBody")}
      onClose={() => {
        flushSync(onClose);
        closed.current = true;
        if (removed.current) settle(true);
      }}
    >
      {(done) => (
        <DeleteChoice
          onDone={done}
          onDelete={async () => {
            const from = window.location.pathname;
            await artifactApi.remove(local.id);
            removed.current = true;
            if (closed.current) settle(window.location.pathname === from);
          }}
        />
      )}
    </Sheet>
  );
}

function LocalProject({ local, onDone }: { local: LibraryItem; onDone: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [state, setState] = useState<"idle" | "moving" | "failed">("idle");
  const here = local.type === "artifact" ? local.artifact.projectId : null;
  const move = async (projectId: string) => {
    if (projectId === here) return onDone();
    setState("moving");
    try {
      if (local.type === "artifact") await artifactApi.update(local.id, { projectId });
      else await projectApi.addFile(projectId, local.id);
      void client.invalidateQueries({ queryKey: artifactKeys.all });
      void client.invalidateQueries({ queryKey: projectKeys.all });
      feel("done");
      onDone();
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <fieldset className="ph-plain" disabled={state === "moving"} aria-busy={state === "moving"}>
      <ProjectPage current={here} required onPick={(project) => (project ? void move(project.id) : undefined)} />
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {t("files.move.failed")}
        </p>
      ) : null}
      <p className="ph-page-foot">{t("files.move.help")}</p>
    </fieldset>
  );
}
