import { DotsThreeIcon } from "@phosphor-icons/react";
import { useCallback, useState } from "react";
import type { ProjectChat } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { useSessionPlace } from "../../screens/code/capabilities.ts";
import { useConversationFolders } from "../../screens/code/conversation-folders.ts";
import { projectStartFolder, useProjectFolder, useStartFolder } from "../../screens/code/project-folder.tsx";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { useNewChat } from "../../screens/home/use-new-chat.ts";
import type { ProjectDetail } from "../../screens/work/projects/api.ts";
import { useChatActions, type ActedChat } from "../chats/chat-actions.tsx";
import { ChatRow, ChatRowText } from "../chats/chat-row.tsx";
import { ConnectFirst } from "../connect-first.tsx";
import { FilesIcon, FolderIcon, PenNibIcon, SlidersHorizontalIcon, WifiSlashIcon } from "../../components/icons.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useLeave } from "../leave.ts";
import { NewChatDock } from "../new/new-chat-dock.tsx";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow } from "../rows.tsx";
import { useKeptScroll } from "../scroller.ts";
import { feel } from "../touch.ts";
import { FolderSheet } from "./folder-sheet.tsx";
import { projectDefaultsPath, projectFilesPath, projectInstructionsPath, projectsPath } from "./paths.ts";
import { useProjectActions } from "./project-actions.tsx";
import { ProjectNotReady, useProjectHere } from "./project-here.tsx";
import { firstLine, useModelName } from "./project-words.ts";
import "./projects.css";

function ProjectOptions({ project }: { project: ProjectDetail["project"] }) {
  const { t } = useI18n();
  const leave = useLeave(projectsPath);
  const actions = useProjectActions(leave);
  const [row, setRow] = useState<HeldRow | null>(null);
  const close = useCallback(() => setRow(null), []);
  return (
    <>
      <button
        type="button"
        className="ph-round-glass ph-glass"
        aria-label={t("work.project.more")}
        aria-haspopup="menu"
        aria-expanded={row !== null}
        onClick={(event) => {
          feel("tap");
          setRow(heldRowOf(event.currentTarget));
        }}
      >
        <DotsThreeIcon size={24} weight="bold" aria-hidden="true" />
      </button>
      {row ? (
        <ItemMenu
          label={t("work.project.more")}
          row={row}
          side="end"
          entries={actions.entries(project)}
          onClose={close}
        />
      ) : null}
      {actions.sheets}
    </>
  );
}

function ProjectParts({ detail: { project, files } }: { detail: ProjectDetail }) {
  const { t } = useI18n();
  const place = useSessionPlace();
  const folder = useProjectFolder(project.id);
  const model = useModelName(project.model);
  const [folderOpen, setFolderOpen] = useState(false);
  return (
    <div className="ph-group ph-project-parts">
      <GoRow
        icon={PenNibIcon}
        label={t("work.project.instructions")}
        value={firstLine(project.instructions) ?? t("phoneScreens.projects.noInstructions")}
        to={projectInstructionsPath(project.id)}
      />
      <GoRow
        icon={FilesIcon}
        label={t("work.project.files")}
        value={files.length > 0 ? String(files.length) : t("phoneScreens.projects.noFiles")}
        to={projectFilesPath(project.id)}
      />
      <GoRow
        icon={SlidersHorizontalIcon}
        label={t("work.project.defaults")}
        value={model ?? t("work.project.useDefault")}
        to={projectDefaultsPath(project.id)}
      />
      {place ? (
        <OpenRow
          icon={FolderIcon}
          label={t("code.project.folder")}
          value={folder.data ? folder.data.name : folder.isLoading ? null : t("phoneScreens.projects.noFolder")}
          onOpen={() => setFolderOpen(true)}
        />
      ) : null}
      {folderOpen && place ? (
        <FolderSheet projectId={project.id} place={place} onClose={() => setFolderOpen(false)} />
      ) : null}
    </div>
  );
}

function actedChat(chat: ProjectChat, projectId: string): ActedChat {
  return { ...chat, projectId, archivedAt: null };
}

export function ProjectChats({ projectId, chats }: { projectId: string; chats: ProjectChat[] }) {
  const { t } = useI18n();
  const folders = useConversationFolders();
  const actions = useChatActions();
  const [held, setHeld] = useState<{ chat: ProjectChat; row: HeldRow } | null>(null);
  const letGo = useCallback(() => setHeld(null), []);
  return (
    <section aria-labelledby="ph-project-chats">
      <div className="ph-section">
        <h2 id="ph-project-chats">{t("work.project.chats")}</h2>
        {chats.length > 0 ? <span className="ph-section-count num">{chats.length}</span> : null}
      </div>
      {chats.length === 0 ? (
        <p className="ph-help">{t("phoneScreens.projects.noChats")}</p>
      ) : (
        <ul className="ph-chats">
          {chats.map((chat) => (
            <ChatRow
              key={chat.id}
              chat={chat}
              line={chat.snippet}
              folder={folders.get(chat.id)}
              onHold={(row) => setHeld({ chat, row })}
              onSwipe={(side) => {
                const acted = actedChat(chat, projectId);
                if (side === "left") actions.archive(acted);
                else actions.pin(acted);
              }}
            />
          ))}
        </ul>
      )}
      {held ? (
        <ItemMenu
          label={t("chat.menu.label")}
          row={held.row}
          lifted={
            <div className="ph-chat-link">
              <ChatRowText chat={held.chat} line={held.chat.snippet} folder={folders.get(held.chat.id)} />
            </div>
          }
          entries={actions.entries(actedChat(held.chat, projectId))}
          onClose={letGo}
        />
      ) : null}
      {actions.sheets}
    </section>
  );
}

function ProjectRoom({ detail }: { detail: ProjectDetail }) {
  const { t } = useI18n();
  const { project, chats } = detail;
  const offline = useOffline();
  const setup = useNoAi();
  const folder = useProjectFolder(project.id);
  const chat = useNewChat({ projectId: project.id, projectModel: project.model });
  useStartFolder(chat.work, projectStartFolder(folder.data));
  useKeptScroll(`project:${project.id}`, true);
  return (
    <PhoneRoom
      refreshes
      parent={projectsPath}
      actions={<ProjectOptions project={project} />}
      dock={
        offline || chat.withoutAi ? null : <NewChatDock chat={chat} placeholder={t("phoneScreens.projects.newChat")} />
      }
    >
      <h1 className="ph-room-name">{project.name}</h1>
      {project.description ? <p className="ph-room-line">{project.description}</p> : null}
      {offline ? (
        <p className="ph-notice" role="status">
          <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{t("offline.banner")}</span>
        </p>
      ) : null}
      <ProjectParts detail={detail} />
      {chat.withoutAi ? <ConnectFirst connect={{ path: setup.setupPath, again: setup.removed }} /> : null}
      <ProjectChats projectId={project.id} chats={chats} />
    </PhoneRoom>
  );
}

export function PhoneProjectScreen() {
  const query = useProjectHere();
  return query.data ? (
    <ProjectRoom key={query.data.project.id} detail={query.data} />
  ) : (
    <ProjectNotReady query={query} />
  );
}
