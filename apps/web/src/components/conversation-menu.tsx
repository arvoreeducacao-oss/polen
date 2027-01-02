import { ArchiveIcon, PencilSimpleIcon, PushPinIcon, PushPinSlashIcon, TrashIcon } from "@phosphor-icons/react";
import { ProjectsIcon } from "./icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { Conversation } from "@polen/shared";
import { api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { keys } from "../lib/queries.ts";
import { canMoveToProject, type MovableConversation } from "./conversation-project-dialog.tsx";
import { MenuConfirm, MenuRow, PointerMenu, type MenuPoint } from "./pointer-menu.tsx";
import { RenameField } from "./rename-field.tsx";

export type ConversationAction = { kind: "pin"; pinned: boolean } | { kind: "archive" } | { kind: "delete" };

export function leavesConversation(action: ConversationAction): boolean {
  return action.kind !== "pin";
}

function useRefreshConversation(id: string) {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ["conversations"] });
    void client.invalidateQueries({ queryKey: keys.conversation(id) });
    void client.invalidateQueries({ queryKey: ["projects"] });
    void client.invalidateQueries({ queryKey: ["search"] });
  };
}

export function PinChatButton({ conversationId, pinned }: { conversationId: string; pinned: boolean }) {
  const { t } = useI18n();
  const refresh = useRefreshConversation(conversationId);
  const pin = useMutation({
    mutationFn: (next: boolean) => api.updateConversation(conversationId, { pinned: next }),
    onSuccess: refresh,
  });
  const label = pin.isError ? t("chat.archiveFailed") : t(pinned ? "chat.menu.unpin" : "chat.menu.pin");
  return (
    <button
      type="button"
      className={`btn sm${pinned ? " pin-on" : ""}`}
      aria-pressed={pinned}
      aria-label={label}
      title={label}
      disabled={pin.isPending}
      onClick={() => pin.mutate(!pinned)}
    >
      <PushPinIcon size={15} weight={pinned ? "fill" : "regular"} />
      <span className="top-label">{label}</span>
    </button>
  );
}

export function ConversationMenu({
  conversation,
  point,
  current,
  onRename,
  onMove,
  onGone,
  onClose,
}: {
  conversation: Pick<Conversation, "pinned"> & MovableConversation;
  point: MenuPoint;
  current: boolean;
  onRename: () => void;
  onMove: () => void;
  onGone?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const refresh = useRefreshConversation(conversation.id);
  const [confirming, setConfirming] = useState(false);
  const action = useMutation({
    mutationFn: async (action: ConversationAction) => {
      if (action.kind === "delete") await api.deleteConversation(conversation.id);
      else if (action.kind === "archive") await api.updateConversation(conversation.id, { archived: true });
      else await api.updateConversation(conversation.id, { pinned: action.pinned });
    },
    onSuccess: (_, done) => {
      refresh();
      if (leavesConversation(done)) {
        if (current) navigate("/");
        onGone?.();
      }
      onClose();
    },
  });
  const title = conversation.title || t("chat.untitled");
  return (
    <PointerMenu
      point={point}
      label={t("chat.menu.label")}
      side="bottom"
      className="conversation-menu"
      onClose={onClose}
    >
      {confirming ? (
        <MenuConfirm
          text={t("chat.menu.deleteConfirm", { title })}
          cancel={t("common.cancel")}
          confirm={t("chat.menu.delete")}
          busy={action.isPending}
          onCancel={onClose}
          onConfirm={() => action.mutate({ kind: "delete" })}
        />
      ) : (
        <>
          <MenuRow
            Icon={PencilSimpleIcon}
            label={t("chat.menu.rename")}
            onClick={() => {
              onClose();
              onRename();
            }}
          />
          <MenuRow
            Icon={conversation.pinned ? PushPinSlashIcon : PushPinIcon}
            label={conversation.pinned ? t("chat.menu.unpin") : t("chat.menu.pin")}
            disabled={action.isPending}
            onClick={() => action.mutate({ kind: "pin", pinned: !conversation.pinned })}
          />
          {canMoveToProject(conversation) ? (
            <MenuRow
              Icon={ProjectsIcon}
              label={t("chat.menu.moveToProject")}
              disabled={action.isPending}
              onClick={() => {
                onClose();
                onMove();
              }}
            />
          ) : null}
          <MenuRow
            Icon={ArchiveIcon}
            label={t("chat.archive")}
            disabled={action.isPending}
            onClick={() => action.mutate({ kind: "archive" })}
          />
          <div className="divider" role="separator" />
          <MenuRow
            Icon={TrashIcon}
            label={t("chat.menu.delete")}
            danger
            disabled={action.isPending}
            onClick={() => setConfirming(true)}
          />
        </>
      )}
      {action.isError ? (
        <p className="pointer-menu-error" role="alert">
          {t("chat.archiveFailed")}
        </p>
      ) : null}
    </PointerMenu>
  );
}

export function ConversationRename({
  conversation,
  onDone,
  className,
}: {
  conversation: Pick<Conversation, "id" | "title">;
  onDone: () => void;
  className?: string;
}) {
  const { t } = useI18n();
  const refresh = useRefreshConversation(conversation.id);
  return (
    <RenameField
      value={conversation.title}
      label={t("chat.renameLabel")}
      maxLength={120}
      className={className}
      onSave={async (title) => {
        await api.updateConversation(conversation.id, { title });
        refresh();
      }}
      onDone={onDone}
    />
  );
}
