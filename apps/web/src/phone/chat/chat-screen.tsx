import { ArrowDownIcon, DotsThreeIcon } from "@phosphor-icons/react";
import {
  ArchiveIcon,
  ChatCircleSlashIcon,
  CloudSlashIcon,
  TemporaryIcon,
  WifiSlashIcon,
} from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import type { Approval, Conversation, ListedConversation } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useOpenApprovals } from "../../components/approval-card.tsx";
import { DiagramPlaceProvider } from "../../components/diagram-place.tsx";
import { Working } from "../../components/message-view.tsx";
import { useWorkingFor } from "../../components/work-steps.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { handoffText } from "../../lib/pending-turn.ts";
import { useArchive } from "../../screens/chat/archive.tsx";
import { useChat, type Chat } from "../../screens/chat/use-chat.ts";
import { FolderDialog } from "../../screens/code/folder-dialog.tsx";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { WorkChatAside } from "../../screens/work/chat-aside.tsx";
import { clearSelection } from "../../screens/work/editable/editing-store.ts";
import { SelectionChip } from "../../screens/work/editable/selection-chip.tsx";
import { LiveViewStateChip } from "../../screens/work/live-views/live-view-chip.tsx";
import { clearLiveViewState } from "../../screens/work/live-views/live-view-store.ts";
import { useProject } from "../../screens/work/projects/api.ts";
import { PhoneAsks } from "../asks/asks.tsx";
import { decisionsIn, latestApprovals } from "../asks/decisions.tsx";
import { LimitCard } from "../asks/limit-card.tsx";
import { PhoneComposer } from "../composer/phone-composer.tsx";
import { FileSheet } from "../file/file-sheet.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { AnswerTurn } from "./answer-turn.tsx";
import { ChatMenu, hasChatMenu } from "./chat-menu.tsx";
import { CompareTurn } from "./compare-turn.tsx";
import { UserTurn } from "./user-turn.tsx";
import "./chat.css";

function RoomTitle({ title, onOpen, children }: { title: string; onOpen?: () => void; children?: ReactNode }) {
  return (
    <div className="ph-pill ph-glass">
      <h1 className="ph-cut">
        {onOpen ? (
          <button type="button" className="ph-pill-open" aria-haspopup="dialog" onClick={onOpen}>
            {title}
          </button>
        ) : (
          title
        )}
      </h1>
      {children}
    </div>
  );
}

function MoreButton({ onOpen }: { onOpen?: () => void }) {
  const { t } = useI18n();
  return (
    <RoomButton label={t("chat.menu.label")} opens="dialog" disabled={!onOpen} onClick={onOpen}>
      <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
    </RoomButton>
  );
}

function WorkingLine({ since }: { since: number }) {
  return <span className="ph-pill-line ph-cut">{useWorkingFor(since)}</span>;
}

function ProjectLine({ projectId }: { projectId: string }) {
  const project = useProject(projectId);
  const name = project.data?.project.name;
  return name ? <span className="ph-pill-line ph-cut">{name}</span> : null;
}

function StateLine({ chat }: { chat: Chat }) {
  const { t } = useI18n();
  const { conversation, messages } = chat.data;
  const working = messages.findLast((message) => message.status === "streaming");
  if (chat.waitingApprovals.length > 0)
    return <span className="ph-pill-line ph-cut">{t("approvals.waitingChat")}</span>;
  if (working) return <WorkingLine since={Date.parse(working.createdAt)} />;
  return conversation.projectId ? <ProjectLine projectId={conversation.projectId} /> : null;
}

function ArchivedLine({ conversation }: { conversation: Conversation }) {
  const { t } = useI18n();
  const unarchive = useArchive(conversation.id);
  return (
    <div className="ph-notice ph-archived" role="status">
      <ArchiveIcon size={20} weight="bold" aria-hidden="true" />
      <span className="ph-grow">{t(unarchive.isError ? "chat.archiveFailed" : "chat.archivedBanner")}</span>
      <button
        type="button"
        className="ph-section-go"
        disabled={unarchive.isPending}
        onClick={() =>
          unarchive.mutate(false, {
            onSuccess: () => feel("done"),
            onError: () => feel("wrong"),
          })
        }
      >
        {t("chat.unarchive")}
      </button>
    </div>
  );
}

function Notices({ chat }: { chat: Chat }) {
  const { t } = useI18n();
  const { conversation, savedOffline } = chat.data;
  return (
    <>
      {savedOffline || chat.offline ? (
        <p className="ph-notice" role="status">
          <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{t("offline.savedCopy")}</span>
        </p>
      ) : null}
      {conversation.incognito ? (
        <p className="ph-notice">
          <TemporaryIcon size={20} weight="fill" aria-hidden="true" />
          <span className="ph-grow">{t("chat.incognitoBanner")}</span>
        </p>
      ) : null}
      {conversation.archivedAt ? <ArchivedLine conversation={conversation} /> : null}
    </>
  );
}

function Said({ text }: { text: string }) {
  return (
    <div className="msg-u">
      <div className="stack">
        <div className="bubble">{text}</div>
      </div>
    </div>
  );
}

const none: Approval[] = [];

function focusBox() {
  document.querySelector<HTMLTextAreaElement>(".ph-room-dock textarea")?.focus();
}

function Thread({ chat }: { chat: Chat }) {
  const { t } = useI18n();
  const { id, data, rows, awaiting, limit } = chat;
  const streamed = data.approvals ?? none;
  const { loaded, pending, markDecided } = useOpenApprovals(id, streamed);
  const known = useMemo(() => latestApprovals(loaded, streamed), [loaded, streamed]);
  const client = useQueryClient();
  const settle = (approval: Approval) => {
    markDecided(approval);
    void client.invalidateQueries({ queryKey: ["approvals", id] });
  };
  return (
    <div className="ph-thread" ref={chat.thread}>
      {rows.length === 0 && !awaiting.waiting ? <p className="ph-thread-empty">{t("chat.empty")}</p> : null}
      {rows.map((row) => {
        if (row.kind === "user")
          return <UserTurn key={row.message.id} message={row.message} {...chat.userProps(row.message)} />;
        if (row.kind === "compare")
          return <CompareTurn key={row.messages[0]?.id} messages={row.messages} conversationId={id} />;
        return (
          <AnswerTurn
            key={row.message.id}
            message={row.message}
            actions={chat.assistantProps(row.message)}
            decided={decisionsIn(row.message, known)}
            errorShownBelow={row.message.id === limit?.message.id}
          />
        );
      })}
      {awaiting.userText ? <Said text={awaiting.userText} /> : null}
      {awaiting.waiting ? (
        <div className="msg-a">
          <Working label={t("chat.thinking")} />
        </div>
      ) : null}
      <PhoneAsks pending={pending} onDecided={settle} onWrite={focusBox} />
      {limit ? (
        <LimitCard
          message={limit.message}
          fallbacks={limit.fallbacks}
          failed={limit.failed}
          onContinue={chat.continueAfterLimit}
        />
      ) : null}
    </div>
  );
}

function ConnectLine() {
  const { t } = useI18n();
  const { setupPath, removed } = useNoAi();
  return (
    <div className="ph-notice ph-notice-act ph-glass" role="status">
      <span className="ph-grow">{t(removed ? "noAi.removed" : "noAi.reply")}</span>
      <Link className="ph-bt go" to={setupPath} onClick={() => feel("tap")}>
        {t(removed ? "noAi.signInAgain" : "noAi.connect")}
      </Link>
    </div>
  );
}

function Dock({ chat }: { chat: Chat }) {
  const { t } = useI18n();
  const { id, data, folder, selection, viewState, openQuestion, waitingApprovals } = chat;
  const waiting = waitingApprovals.length > 0;
  const fileOpen = useSearchParams()[0].has("artifact");
  const placeholder = openQuestion
    ? t("question.composer")
    : data.running
      ? t("phoneScreens.chat.whileWorking")
      : waiting
        ? t("composer.replyOrInstead")
        : t(fileOpen ? "phoneScreens.file.askChange" : "composer.reply");
  return (
    <>
      <button
        type="button"
        className="ph-jump ph-glass"
        data-visible={chat.away}
        aria-hidden={!chat.away}
        tabIndex={chat.away ? 0 : -1}
        onClick={() => {
          feel("tap");
          chat.scrollToBottom();
        }}
      >
        <ArrowDownIcon size={16} weight="bold" aria-hidden="true" />
        {t(waiting ? "approvals.waitingChat" : "phoneScreens.chat.latest")}
      </button>
      {folder.attaching ? (
        <p className="ph-dock-note" role="status">
          {t("code.attach.attaching", { folder: folder.attaching.name })}
        </p>
      ) : folder.error ? (
        <p className="ph-dock-note wrong" role="alert">
          {t(`code.error.${folder.error}` as MessageKey)}
        </p>
      ) : null}
      {chat.offline || data.savedOffline ? (
        <p className="ph-dock-note ph-dock-alone">{t("offline.replyLater")}</p>
      ) : chat.noAi ? (
        <ConnectLine />
      ) : (
        <PhoneComposer
          picker={chat.picker}
          onPickerChange={chat.changePicker}
          insert={chat.askedText}
          opening={chat.opening}
          shared={chat.shared}
          onSubmit={chat.send}
          running={data.running && !openQuestion}
          onStop={chat.stop}
          placeholder={placeholder}
          folder={
            data.conversation.incognito || data.conversation.archivedAt
              ? undefined
              : {
                  disabled: data.running || Boolean(folder.attaching),
                  onPick: (picked) => void folder.attach(picked),
                  onAdd: () => folder.setDialog(true),
                }
          }
          quote={
            selection || viewState ? (
              <div className="ph-box-lead">
                {selection ? <SelectionChip selection={selection} onClear={() => clearSelection(id)} /> : null}
                {viewState ? (
                  <LiveViewStateChip label={viewState.label} onClear={() => clearLiveViewState(id)} />
                ) : null}
              </div>
            ) : undefined
          }
        />
      )}
    </>
  );
}

function BoxSkeleton() {
  return (
    <div className="ph-box ph-box-loading" aria-hidden="true">
      <span className="skeleton" />
    </div>
  );
}

function useKnownTitle(conversationId: string): string {
  const client = useQueryClient();
  for (const [, chats] of client.getQueriesData<ListedConversation[]>({ queryKey: ["conversations"] })) {
    const known = Array.isArray(chats) ? chats.find((chat) => chat.id === conversationId) : undefined;
    if (known) return known.title;
  }
  return "";
}

const skeletonLines = [
  ["92%", "84%", "97%", "58%"],
  ["88%", "64%"],
] as const;

export function PhoneChatLoading({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const location = useLocation();
  const title = useKnownTitle(conversationId);
  const asked = handoffText(location.state);
  return (
    <PhoneRoom title={title ? <RoomTitle title={title} /> : null} actions={<MoreButton />} dock={<BoxSkeleton />}>
      <div className="ph-thread" role="status">
        <span className="sr-only">{t("phoneScreens.chat.loading")}</span>
        {asked !== null ? (
          <>
            {asked.trim() ? <Said text={asked} /> : null}
            <div className="msg-a">
              <Working label={t("chat.thinking")} />
            </div>
          </>
        ) : (
          <div aria-hidden="true">
            <span className="skeleton ph-skeleton-said" />
            {skeletonLines.map((lines, index) => (
              <div key={index} className="ph-skeleton-answer">
                {lines.map((width) => (
                  <span key={width} className="skeleton" style={{ width }} />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </PhoneRoom>
  );
}

export function PhoneChatScreen({ conversationId }: { conversationId: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const chat = useChat(conversationId);
  const [menuOpen, setMenuOpen] = useState(false);
  const openMenu = () => {
    feel("tap");
    setMenuOpen(true);
  };

  if (chat.state === "loading") return <PhoneChatLoading conversationId={conversationId} />;
  if (chat.state === "missing")
    return (
      <PhoneRoom>
        <PhoneBlank icon={<ChatCircleSlashIcon size={30} weight="bold" />} title={t("chat.notFound")}>
          <button
            type="button"
            className="ph-bt go"
            onClick={() => {
              feel("tap");
              void navigate("/", { replace: true });
            }}
          >
            {t("nav.newChat")}
          </button>
        </PhoneBlank>
      </PhoneRoom>
    );
  if (chat.state === "offline")
    return (
      <PhoneRoom>
        <PhoneBlank
          icon={<CloudSlashIcon size={30} weight="bold" />}
          title={t("offline.notSaved")}
          text={t("offline.notSavedHelp")}
        />
      </PhoneRoom>
    );
  if (chat.state === "error")
    return (
      <PhoneRoom>
        <PhoneListError
          error={chat.error}
          title={t("phoneScreens.chat.failed")}
          text={t("phoneScreens.chat.failedHelp")}
          onRetry={chat.retry}
        />
      </PhoneRoom>
    );

  const { id, title, data, folder } = chat;
  const hasMenu = hasChatMenu(chat);
  return (
    <DiagramPlaceProvider conversationId={id}>
      <PhoneRoom
        scroller={chat.scroller}
        title={
          <RoomTitle title={title} onOpen={hasMenu ? openMenu : undefined}>
            <StateLine chat={chat} />
          </RoomTitle>
        }
        actions={hasMenu ? <MoreButton onOpen={openMenu} /> : null}
        over={
          <WorkChatAside
            conversationId={id}
            messages={data.messages}
            model={chat.picker.model ?? data.conversation.model}
            previews={data.previews}
            startedHere={chat.startedHere}
            pane={FileSheet}
          />
        }
        dock={<Dock chat={chat} />}
      >
        <Notices chat={chat} />
        <Thread chat={chat} />
      </PhoneRoom>
      <ChatMenu chat={chat} open={menuOpen} onClose={() => setMenuOpen(false)} />
      {folder.dialog ? (
        <FolderDialog
          cloud={folder.place === "cloud"}
          onClose={() => folder.setDialog(false)}
          onAdded={(added) => {
            folder.setDialog(false);
            void folder.attach(added);
          }}
        />
      ) : null}
    </DiagramPlaceProvider>
  );
}
