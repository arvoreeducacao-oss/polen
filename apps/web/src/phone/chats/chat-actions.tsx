import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  ExportIcon,
  FolderSimplePlusIcon,
  PencilSimpleIcon,
  PushPinIcon,
  PushPinSlashIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Conversation, ListedConversation } from "@polen/shared";
import { canMoveToProject } from "../../components/conversation-project-dialog.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { shareTargetOf } from "../../screens/chat/share-target.ts";
import { useDriveStatus } from "../../screens/drive/api.ts";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { NameForm } from "../name-form.tsx";
import { ShareTarget } from "../share/share-target.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { ProjectChoice } from "./project-choice.tsx";

export const maxChatTitleLength = 120;

export function withoutChat(chats: ListedConversation[], id: string): ListedConversation[] {
  return chats.filter((chat) => chat.id !== id);
}

export function withPin(chats: ListedConversation[], id: string, pinned: boolean): ListedConversation[] {
  const next = chats.map((chat) => (chat.id === id ? { ...chat, pinned } : chat));
  return next.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || (a.updatedAt === b.updatedAt ? 0 : b.updatedAt > a.updatedAt ? 1 : -1),
  );
}

export function RenameForm({
  title,
  onDone,
  onSave,
}: {
  title: string;
  onDone: () => void;
  onSave: (title: string) => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <NameForm
      label={t("chat.renameLabel")}
      initial={title}
      maxLength={maxChatTitleLength}
      submit={t("common.save")}
      failed={t("chat.archiveFailed")}
      onDone={onDone}
      onSave={onSave}
    />
  );
}

export function DeleteChoice({
  label,
  onDone,
  onDelete,
}: {
  label?: string;
  onDone: () => void;
  onDelete: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "deleting" | "failed">("idle");
  const remove = async () => {
    setState("deleting");
    try {
      await onDelete();
      feel("done");
      onDone();
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <>
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {t("chat.archiveFailed")}
        </p>
      ) : null}
      <div className="ph-pair">
        <button type="button" className="ph-bt wide" data-first-focus onClick={onDone}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="ph-bt danger wide"
          disabled={state === "deleting"}
          onClick={() => void remove()}
        >
          {label ?? t("chat.menu.delete")}
        </button>
      </div>
    </>
  );
}

function ShareChat({ chat, onClose }: { chat: Pick<Conversation, "id">; onClose: () => void }) {
  const { t } = useI18n();
  const target = useQuery({
    queryKey: ["share-target", chat.id],
    queryFn: async () => {
      const { conversation, messages } = await api.conversation(chat.id);
      return shareTargetOf(conversation, messages, conversation.title || t("chat.untitled"));
    },
    staleTime: 0,
  });
  const failed = target.isError;
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!failed) return;
    feel("wrong");
    showToast({ text: t("phoneScreens.share.chatFailed") });
    latest.current();
  }, [failed, t]);
  return target.data ? <ShareTarget target={target.data} onClose={onClose} /> : null;
}

export type ActedChat = Pick<
  Conversation,
  "id" | "title" | "kind" | "pinned" | "archivedAt" | "projectId" | "incognito"
>;

type Step = { kind: "rename" | "move" | "share" | "delete"; chat: ActedChat };

export function useChatActions(): {
  entries: (chat: ActedChat) => ItemMenuEntry[];
  pin: (chat: ActedChat) => void;
  archive: (chat: ActedChat) => void;
  bringBack: (chat: ActedChat) => Promise<void>;
  rename: (chat: ActedChat, title: string) => Promise<void>;
  remove: (chat: ActedChat) => Promise<void>;
  sheets: ReactNode;
} {
  const { t } = useI18n();
  const client = useQueryClient();
  const drive = useDriveStatus();
  const [step, setStep] = useState<Step | null>(null);
  const close = useCallback(() => setStep(null), []);

  const change = (next: (chats: ListedConversation[]) => ListedConversation[]) => {
    client.setQueriesData<ListedConversation[]>({ queryKey: keys.conversations("recent") }, (chats) =>
      Array.isArray(chats) ? next(chats) : chats,
    );
  };
  const refresh = (id: string, gone = false) => {
    void client.invalidateQueries({ queryKey: ["conversations"] });
    void client.invalidateQueries({ queryKey: keys.conversation(id), refetchType: gone ? "none" : "active" });
    void client.invalidateQueries({ queryKey: ["projects"] });
    void client.invalidateQueries({ queryKey: ["search"] });
  };
  const failed = (id: string) => {
    feel("wrong");
    showToast({ text: t("chat.archiveFailed") });
    refresh(id);
  };

  const setPin = async (chat: ActedChat, pinned: boolean) => {
    feel("pick");
    change((chats) => withPin(chats, chat.id, pinned));
    try {
      await api.updateConversation(chat.id, { pinned });
      showToast({ text: t(pinned ? "phoneScreens.chats.pin" : "phoneScreens.chats.unpin") });
      refresh(chat.id);
    } catch {
      failed(chat.id);
    }
  };

  const bringBack = async (chat: ActedChat) => {
    try {
      await api.updateConversation(chat.id, { archived: false });
      feel("done");
      refresh(chat.id);
      return true;
    } catch {
      failed(chat.id);
      return false;
    }
  };

  const archive = async (chat: ActedChat) => {
    change((chats) => withoutChat(chats, chat.id));
    try {
      await api.updateConversation(chat.id, { archived: true });
      feel("done");
      showToast({
        text: t("phoneScreens.chats.archived"),
        action: { label: t("phoneScreens.undo"), run: () => void bringBack(chat) },
      });
      refresh(chat.id);
    } catch {
      failed(chat.id);
    }
  };

  const rename = async (chat: ActedChat, title: string) => {
    await api.updateConversation(chat.id, { title });
    refresh(chat.id);
  };

  const remove = async (chat: ActedChat) => {
    await api.deleteConversation(chat.id);
    change((chats) => withoutChat(chats, chat.id));
    refresh(chat.id, true);
  };

  const deleting = (chat: ActedChat): ItemMenuEntry => ({
    id: "delete",
    icon: TrashIcon,
    label: t("chat.menu.delete"),
    danger: true,
    onSelect: () => setStep({ kind: "delete", chat }),
  });

  const restore = async (chat: ActedChat) => {
    if (await bringBack(chat)) showToast({ text: t("phoneScreens.chats.unarchived") });
  };

  const archivedEntries = (chat: ActedChat): ItemMenuEntry[] => [
    {
      id: "unarchive",
      icon: ArrowCounterClockwiseIcon,
      label: t("chat.unarchive"),
      onSelect: () => void restore(chat),
    },
    deleting(chat),
  ];

  const listedEntries = (chat: ActedChat): ItemMenuEntry[] => [
    {
      id: "pin",
      icon: chat.pinned ? PushPinSlashIcon : PushPinIcon,
      label: t(chat.pinned ? "chat.menu.unpin" : "chat.menu.pin"),
      onSelect: () => void setPin(chat, !chat.pinned),
    },
    {
      id: "rename",
      icon: PencilSimpleIcon,
      label: t("chat.menu.rename"),
      onSelect: () => setStep({ kind: "rename", chat }),
    },
    ...(canMoveToProject(chat)
      ? [
          {
            id: "move",
            icon: FolderSimplePlusIcon,
            label: t("chat.menu.moveToProject"),
            onSelect: () => setStep({ kind: "move", chat }),
          },
        ]
      : []),
    ...(drive.data?.state === "ready" && canMoveToProject(chat)
      ? [
          {
            id: "share",
            icon: ExportIcon,
            label: t("drive.share.button"),
            onSelect: () => setStep({ kind: "share", chat }),
          },
        ]
      : []),
    { id: "archive", icon: ArchiveIcon, label: t("chat.archive"), apart: true, onSelect: () => void archive(chat) },
    deleting(chat),
  ];

  const sheets =
    step?.kind === "rename" ? (
      <Sheet title={t("phoneScreens.chats.rename")} onClose={close}>
        {(done) => <RenameForm title={step.chat.title} onDone={done} onSave={(title) => rename(step.chat, title)} />}
      </Sheet>
    ) : step?.kind === "move" ? (
      <Sheet title={t("chat.menu.moveToProject")} sub={step.chat.title || t("chat.untitled")} onClose={close}>
        {(done) => <ProjectChoice chat={step.chat} onDone={done} />}
      </Sheet>
    ) : step?.kind === "share" ? (
      <ShareChat chat={step.chat} onClose={close} />
    ) : step?.kind === "delete" ? (
      <Sheet
        title={t("phoneScreens.chats.deleteTitle", { title: step.chat.title || t("chat.untitled") })}
        sub={t("phoneScreens.chats.deleteHelp")}
        onClose={close}
      >
        {(done) => <DeleteChoice onDone={done} onDelete={() => remove(step.chat)} />}
      </Sheet>
    ) : null;

  return {
    entries: (chat) => (chat.archivedAt === null ? listedEntries(chat) : archivedEntries(chat)),
    pin: (chat) => void setPin(chat, !chat.pinned),
    archive: (chat) => void archive(chat),
    bringBack: restore,
    rename,
    remove,
    sheets,
  };
}
