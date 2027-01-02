import { type Icon } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router";
import { ArtifactKind, isAuto, modelDisplayName } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import {
  attachedFileKind,
  AttachedFileCard,
  AttachedFileWords,
  AttachedPicture,
  attachedFileUrl,
} from "../../components/attachment-preview.tsx";
import { canMoveToProject } from "../../components/conversation-project-dialog.tsx";
import { canGiveFile, giveFile } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import type { Chat } from "../../screens/chat/use-chat.ts";
import { useDriveStatus } from "../../screens/drive/api.ts";
import { artifactHref } from "../../screens/work/artifacts/artifact-card.tsx";
import { KindIcon, kindLabelKey } from "../../screens/work/artifacts/kind.tsx";
import { useProject } from "../../screens/work/projects/api.ts";
import { withScreens } from "../../screens/work/screens-panel.tsx";
import { DeleteChoice, RenameForm, useChatActions } from "../chats/chat-actions.tsx";
import { ProjectChoice } from "../chats/project-choice.tsx";
import { ModelPage } from "../composer/add-pages.tsx";
import { chosenModel } from "../composer/pick-model.ts";
import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  ComposeIcon,
  CubeIcon,
  DownloadSimpleIcon,
  ExportIcon,
  FilesIcon,
  FrameCornersIcon,
  PencilSimpleIcon,
  ProjectsIcon,
  PushPinIcon,
  PushPinSlashIcon,
  TrashIcon,
} from "../../components/icons.tsx";
import { useLeave } from "../leave.ts";
import { OpenRow } from "../rows.tsx";
import { ShareTarget } from "../share/share-target.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { filesOfChat, sinceDay, type ChatFiles } from "./chat-files.ts";

type Page = "all" | "files" | "project" | "model" | "rename" | "delete";

const pageTitles: Record<Exclude<Page, "all" | "delete">, MessageKey> = {
  files: "phoneScreens.chat.files",
  project: "phoneScreens.add.project",
  model: "phoneScreens.add.model",
  rename: "phoneScreens.chats.rename",
};

type Tile = { id: string; icon: Icon; label: string; row?: string; onPress: () => void };

function givesMarkdown(): boolean {
  return canGiveFile(new File(["#"], "chat.md", { type: "text/markdown" }));
}

function isOnline(chat: Chat): boolean {
  return !chat.offline && !chat.data.savedOffline;
}

export function hasChatMenu(chat: Chat): boolean {
  return isOnline(chat) || (chat.data.messages.length > 0 && givesMarkdown());
}

function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <div className="ph-sources ph-tiles">
      {tiles.map(({ id, icon: TileIcon, label, onPress }) => (
        <button key={id} type="button" onClick={onPress}>
          <TileIcon size={24} weight="fill" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

function FilesPage({ files, onOpen }: { files: ChatFiles; onOpen: (to: string) => void }) {
  const { t } = useI18n();
  const location = useLocation();
  const kindName = (kind: string) => {
    const known = ArtifactKind.safeParse(kind);
    return known.success ? t(kindLabelKey[known.data]) : kind;
  };
  return (
    <>
      {files.made.length > 0 ? (
        <section className="ph-led ph-sheet-led" aria-label={t("phoneScreens.chat.filesMade")}>
          <h3 className="ph-page-group">{t("phoneScreens.chat.filesMade")}</h3>
          {files.made.map((part) => {
            const artifact = part.type === "artifact";
            return (
              <button
                key={artifact ? part.artifactId : part.itemId}
                type="button"
                className="ph-item"
                onClick={() => {
                  feel("tap");
                  onOpen(
                    artifact
                      ? artifactHref(location.pathname, location.search, part.artifactId, part.version, "latest")
                      : `${location.pathname}?${withScreens(new URLSearchParams(location.search), part).toString()}`,
                  );
                }}
              >
                <span className="ph-tile" aria-hidden="true">
                  {artifact ? (
                    <KindIcon kind={part.kind} size={22} weight="fill" />
                  ) : (
                    <FrameCornersIcon size={22} weight="fill" />
                  )}
                </span>
                <span className="ph-grow">
                  <span className="ph-item-title ph-cut">{part.title}</span>
                  <span className="ph-item-line ph-cut">
                    {artifact
                      ? t("work.artifact.cardMeta", { kind: kindName(part.kind), version: part.version })
                      : t("work.screens.cardMeta", { file: part.file })}
                  </span>
                </span>
              </button>
            );
          })}
        </section>
      ) : null}
      {files.sent.length > 0 ? (
        <section aria-label={t("phoneScreens.chat.filesSent")}>
          <h3 className="ph-page-group">{t("phoneScreens.chat.filesSent")}</h3>
          <ul className="ph-sent-files">
            {files.sent.map((part) => {
              const file = { id: part.fileId, name: part.name, mime: part.mime, size: part.size };
              return (
                <li key={file.id}>
                  {attachedFileKind(file) === "image" ? (
                    <div className="ph-att">
                      <AttachedPicture file={file} />
                      <AttachedFileWords file={file} />
                    </div>
                  ) : (
                    <a className="ph-att" href={attachedFileUrl(file)} target="_blank" rel="noreferrer">
                      <AttachedFileCard file={file} />
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function ChatMenuSheet({ chat, onShare, onClose }: { chat: Chat; onShare: () => void; onClose: () => void }) {
  const { t, plural, locale } = useI18n();
  const navigate = useNavigate();
  const leave = useLeave();
  const actions = useChatActions();
  const { page, open, back, lead } = useSheetPages<Page>("all");
  const { conversation, messages } = chat.data;
  const online = isOnline(chat);
  const archived = conversation.archivedAt !== null;
  const listed = online && !conversation.incognito;
  const project = useProject(conversation.projectId).data?.project.name ?? null;
  const drive = useDriveStatus();
  const files = useMemo(() => filesOfChat(messages), [messages]);
  const model = chosenModel(chat.models?.models ?? [], chat.picker.model);
  const filesCount = files.made.length + files.sent.length;
  const afterwards = useRef<(() => void) | null>(null);

  const facts = [
    messages.length > 0
      ? plural("phoneScreens.chat.since", messages.length, { day: sinceDay(locale, conversation.createdAt) })
      : null,
    online ? null : t("phoneScreens.chats.offline"),
  ].filter(Boolean);

  const exportChat = async () => {
    const given = await giveFile(chat.markdownFile());
    if (given === "given") feel("done");
    if (given !== "failed") return;
    feel("wrong");
    showToast({ text: t("phoneScreens.chat.exportFailed") });
  };

  return (
    <Sheet
      title={
        page === "all"
          ? chat.title
          : page === "delete"
            ? t("phoneScreens.chats.deleteTitle", { title: chat.title })
            : t(pageTitles[page])
      }
      sub={page === "all" ? facts.join(" · ") : page === "delete" ? t("phoneScreens.chats.deleteHelp") : undefined}
      lead={lead}
      onClose={() => {
        flushSync(onClose);
        afterwards.current?.();
      }}
    >
      {(close) => {
        const closeThen = (next: () => void) => {
          afterwards.current = next;
          close();
        };
        const tiles: Tile[] = [
          ...(listed && !archived
            ? [
                {
                  id: "pin",
                  icon: conversation.pinned ? PushPinSlashIcon : PushPinIcon,
                  label: t(conversation.pinned ? "chat.menu.unpin" : "chat.menu.pin"),
                  onPress: () => {
                    actions.pin(conversation);
                    close();
                  },
                },
              ]
            : []),
          ...(online && chat.shareTarget && drive.data?.state === "ready"
            ? [
                {
                  id: "share",
                  icon: ExportIcon,
                  label: t("drive.share.button"),
                  onPress: () => {
                    feel("tap");
                    closeThen(onShare);
                  },
                },
              ]
            : []),
          ...(listed
            ? [
                archived
                  ? {
                      id: "unarchive",
                      icon: ArrowCounterClockwiseIcon,
                      label: t("chat.unarchive"),
                      onPress: () => {
                        void actions.bringBack(conversation);
                        close();
                      },
                    }
                  : {
                      id: "archive",
                      icon: ArchiveIcon,
                      label: t("chat.archive"),
                      onPress: () => {
                        actions.archive(conversation);
                        closeThen(leave);
                      },
                    },
              ]
            : []),
          ...(online
            ? [
                {
                  id: "new",
                  icon: ComposeIcon,
                  label: t("phoneScreens.chat.new"),
                  row: t("nav.newChat"),
                  onPress: () => {
                    feel("tap");
                    closeThen(() => void navigate("/"));
                  },
                },
              ]
            : []),
        ];
        if (page === "files")
          return <FilesPage files={files} onOpen={(to) => closeThen(() => void navigate(to, { replace: true }))} />;
        if (page === "project")
          return (
            <ProjectChoice
              chat={conversation}
              onOpen={project ? () => closeThen(() => void navigate(`/projects/${conversation.projectId}`)) : undefined}
              onDone={back}
            />
          );
        if (page === "model")
          return (
            <ModelPage
              value={chat.picker}
              comparing={false}
              onPick={(value) => {
                chat.changePicker(value);
                back();
              }}
            />
          );
        if (page === "rename")
          return (
            <RenameForm
              title={conversation.title}
              onDone={close}
              onSave={(title) => actions.rename(conversation, title)}
            />
          );
        if (page === "delete")
          return (
            <DeleteChoice
              onDone={() => {
                if (!afterwards.current) back();
              }}
              onDelete={async () => {
                await actions.remove(conversation);
                closeThen(leave);
              }}
            />
          );
        return (
          <>
            {tiles.length > 1 ? <Tiles tiles={tiles} /> : null}
            <div className="ph-sheet-rows">
              {tiles.length === 1
                ? tiles.map(({ id, icon, label, row, onPress }) => (
                    <OpenRow key={id} icon={icon} label={row ?? label} acts onOpen={onPress} />
                  ))
                : null}
              {filesCount > 0 ? (
                <OpenRow
                  icon={FilesIcon}
                  label={t("phoneScreens.chat.files")}
                  value={String(filesCount)}
                  onOpen={() => open("files")}
                />
              ) : null}
              {listed && !archived && canMoveToProject(conversation) ? (
                <OpenRow
                  icon={ProjectsIcon}
                  label={t("phoneScreens.add.project")}
                  value={project}
                  onOpen={() => open("project")}
                />
              ) : null}
              {online && !chat.noAi ? (
                <OpenRow
                  icon={CubeIcon}
                  label={t("phoneScreens.add.model")}
                  value={
                    isAuto(chat.picker.model)
                      ? t("picker.auto")
                      : model
                        ? modelDisplayName(model.label, model.modelId)
                        : null
                  }
                  onOpen={() => open("model")}
                />
              ) : null}
              {online && !archived ? (
                <OpenRow icon={PencilSimpleIcon} label={t("chat.menu.rename")} acts onOpen={() => open("rename")} />
              ) : null}
              {messages.length > 0 && givesMarkdown() ? (
                <OpenRow
                  icon={DownloadSimpleIcon}
                  label={t("chat.export")}
                  acts
                  onOpen={() => {
                    void exportChat();
                    close();
                  }}
                />
              ) : null}
              {listed ? (
                <button
                  type="button"
                  className="ph-item ph-item-slim danger"
                  onClick={() => {
                    feel("tap");
                    open("delete");
                  }}
                >
                  <TrashIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" />
                  <span className="ph-item-title">{t("chat.menu.delete")}</span>
                </button>
              ) : null}
            </div>
          </>
        );
      }}
    </Sheet>
  );
}

export function ChatMenu({ chat, open, onClose }: { chat: Chat; open: boolean; onClose: () => void }) {
  const [sharing, setSharing] = useState(false);
  return (
    <>
      {open ? <ChatMenuSheet chat={chat} onShare={() => setSharing(true)} onClose={onClose} /> : null}
      {sharing && chat.shareTarget ? <ShareTarget target={chat.shareTarget} onClose={() => setSharing(false)} /> : null}
    </>
  );
}
