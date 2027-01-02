import { ArrowDownIcon, CheckIcon, CloudSlashIcon, ColumnsIcon, ExportIcon } from "@phosphor-icons/react";
import { TemporaryIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { modelDisplayName, type Message } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo, modelLogo } from "../../components/brand.tsx";
import { DiagramPlaceProvider } from "../../components/diagram-place.tsx";
import { OfflineNotice } from "../../components/offline-notice.tsx";
import { Composer } from "../../components/composer.tsx";
import { ConversationApprovals } from "../../components/approval-card.tsx";
import { AssistantMessage, MessageTime, UserMessage, Working } from "../../components/message-view.tsx";
import { ConversationSkeleton, EmptyState, ErrorState } from "../../components/states.tsx";
import { api } from "../../lib/api.ts";
import { useConversation } from "../../lib/conversation-stream.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { WorkChatAside } from "../work/chat-aside.tsx";
import { clearSelection } from "../work/editable/editing-store.ts";
import { SelectionChip } from "../work/editable/selection-chip.tsx";
import { LiveViewStateChip } from "../work/live-views/live-view-chip.tsx";
import { clearLiveViewState } from "../work/live-views/live-view-store.ts";
import { ArchiveButton, ArchivedNotice } from "./archive.tsx";
import { ConversationRename, PinChatButton } from "../../components/conversation-menu.tsx";
import { WorkChatHeader } from "../work/projects/project-chip.tsx";
import { CodeSessionScreen } from "../code/session-screen.tsx";
import { useAgentConversationRoute } from "../agents/personal/api.ts";
import { ShareChatButton } from "../drive/save-dialog.tsx";
import { FolderPlusMenu } from "../code/folder-attach.tsx";
import { FolderDialog } from "../code/folder-dialog.tsx";
import { NoAiComposer } from "../connect/no-ai.tsx";
import { composeParam, keepingCompose } from "../home/compose-link.ts";
import { PhoneChatLoading, PhoneChatScreen } from "../../phone/chat/chat-screen.tsx";
import { usePhoneScreens } from "../../phone/phone-screens.ts";
import { LimitNotice } from "./limit-notice.tsx";
import { useChat } from "./use-chat.ts";

export function ChatScreen() {
  const { conversationId } = useParams();
  const phone = usePhoneScreens();
  const conversation = useConversation(conversationId);
  const agentRoute = useAgentConversationRoute(conversationId);
  const [params] = useSearchParams();
  if (agentRoute) return <Navigate to={keepingCompose(agentRoute, params)} replace />;
  if (conversation.isLoading || (agentRoute === undefined && params.has(composeParam))) {
    return phone && conversationId ? <PhoneChatLoading conversationId={conversationId} /> : <ConversationSkeleton />;
  }
  if (conversation.data?.conversation.kind === "code" && conversationId) {
    return <CodeSessionScreen sessionId={conversationId} />;
  }
  if (phone && conversationId) return <PhoneChatScreen key={conversationId} conversationId={conversationId} />;
  return <ChatConversation />;
}

function ChatConversation() {
  const { conversationId } = useParams();
  const { t } = useI18n();
  const navigate = useNavigate();
  const chat = useChat(conversationId);
  const [renamingTitle, setRenamingTitle] = useState(false);

  if (chat.state === "loading") return <ConversationSkeleton />;
  if (chat.state === "missing") {
    return (
      <main className="main">
        <EmptyState icon={<ColumnsIcon size={24} />} title={t("chat.notFound")}>
          <button className="btn" onClick={() => navigate("/")}>
            {t("nav.newChat")}
          </button>
        </EmptyState>
      </main>
    );
  }
  if (chat.state === "offline") {
    return (
      <main className="main">
        <EmptyState icon={<CloudSlashIcon size={24} />} title={t("offline.notSaved")}>
          <p className="sub2">{t("offline.notSavedHelp")}</p>
          <button className="btn" onClick={() => navigate("/")}>
            {t("offline.backHome")}
          </button>
        </EmptyState>
      </main>
    );
  }
  if (chat.state === "error") return <ErrorState error={chat.error} onRetry={() => void chat.retry()} />;

  const { id, title, data, rows, awaiting, picker, folder, limit, selection, viewState, openQuestion } = chat;

  return (
    <DiagramPlaceProvider conversationId={id}>
      <main className="main">
        <div className="top b chat-top">
          {renamingTitle ? (
            <ConversationRename
              conversation={data.conversation}
              className="chat-top-renaming"
              onDone={() => setRenamingTitle(false)}
            />
          ) : (
            <span className="t" onDoubleClick={data.conversation.archivedAt ? undefined : () => setRenamingTitle(true)}>
              {title}
            </span>
          )}
          {chat.waitingApprovals.length > 0 ? (
            <span className="tag warn chat-waiting">
              <span className="rec-wait" aria-hidden="true" />
              {t("approvals.waitingChat")}
            </span>
          ) : null}
          <WorkChatHeader conversation={data.conversation} />
          <span className="sp" />
          {data.conversation.archivedAt || data.conversation.incognito ? null : (
            <>
              <PinChatButton conversationId={id} pinned={data.conversation.pinned} />
              <ArchiveButton conversationId={id} />
            </>
          )}
          {chat.shareTarget ? <ShareChatButton target={chat.shareTarget} /> : null}
          <button
            className="btn sm"
            aria-label={t("chat.export")}
            title={t("chat.export")}
            onClick={chat.exportMarkdown}
          >
            <ExportIcon size={15} />
            <span className="top-label">{t("chat.export")}</span>
          </button>
        </div>
        {data.conversation.incognito ? (
          <div className="col" style={{ paddingTop: 10 }}>
            <div className="notice info">
              <TemporaryIcon size={18} />
              <div className="nx" style={{ fontSize: 13 }}>
                {t("chat.incognitoBanner")}
              </div>
            </div>
          </div>
        ) : null}
        {data.savedOffline || chat.offline ? (
          <div className="col offline-bar">
            <OfflineNotice>{t("offline.savedCopy")}</OfflineNotice>
          </div>
        ) : null}
        {data.conversation.archivedAt ? <ArchivedNotice conversationId={id} /> : null}
        <div className="scroll" ref={chat.scroller}>
          <div
            className="col"
            ref={chat.thread}
            style={{ maxWidth: rows.some((row) => row.kind === "compare") ? 1000 : 740 }}
          >
            {rows.length === 0 && !awaiting.waiting ? (
              <p className="sub2" style={{ marginTop: 40, textAlign: "center" }}>
                {t("chat.empty")}
              </p>
            ) : null}
            {rows.map((row) => {
              if (row.kind === "user")
                return <UserMessage key={row.message.id} message={row.message} {...chat.userProps(row.message)} />;
              if (row.kind === "assistant") {
                return (
                  <AssistantMessage
                    key={row.message.id}
                    message={row.message}
                    errorShownBelow={row.message.id === limit?.message.id}
                    {...chat.assistantProps(row.message)}
                  />
                );
              }
              return <CompareRow key={row.messages[0]?.id} messages={row.messages} conversationId={id} />;
            })}
            {awaiting.userText ? (
              <div className="msg-u">
                <div className="stack">
                  <div className="bubble">{awaiting.userText}</div>
                </div>
              </div>
            ) : null}
            {awaiting.waiting ? (
              <div className="msg-a">
                <Working label={t("chat.thinking")} />
              </div>
            ) : null}
          </div>
        </div>
        <div className="col composer-dock">
          <button
            type="button"
            className="jump"
            data-visible={chat.away}
            aria-hidden={!chat.away}
            tabIndex={chat.away ? 0 : -1}
            aria-label={t("chat.scrollToBottom")}
            title={t("chat.scrollToBottom")}
            onClick={chat.scrollToBottom}
          >
            <ArrowDownIcon size={16} weight="bold" />
          </button>
          <ConversationApprovals key={id} conversationId={id} streamed={data.approvals ?? []} />
          {limit ? (
            <LimitNotice
              message={limit.message}
              fallbacks={limit.fallbacks}
              failed={limit.failed}
              onContinue={chat.continueAfterLimit}
            />
          ) : null}
          {folder.attaching ? (
            <div className="notice" role="status">
              <div className="nx">{t("code.attach.attaching", { folder: folder.attaching.name })}</div>
            </div>
          ) : folder.error ? (
            <div className="notice error" role="alert">
              <div className="nx">{t(`code.error.${folder.error}` as MessageKey)}</div>
            </div>
          ) : null}
          {chat.offline || data.savedOffline ? (
            <p className="sub2 offline-reply">{t("offline.replyLater")}</p>
          ) : chat.noAi ? (
            <NoAiComposer />
          ) : (
            <Composer
              plusMenu={
                data.conversation.incognito || data.conversation.archivedAt
                  ? undefined
                  : (controls) => (
                      <FolderPlusMenu
                        controls={controls}
                        disabled={data.running || Boolean(folder.attaching)}
                        onPick={(picked) => void folder.attach(picked)}
                        onAddFolder={() => folder.setDialog(true)}
                      />
                    )
              }
              picker={picker}
              onPickerChange={chat.changePicker}
              insert={chat.askedText}
              opening={chat.opening}
              shared={chat.shared}
              onSubmit={chat.send}
              extra={
                selection || viewState ? (
                  <>
                    {selection ? <SelectionChip selection={selection} onClear={() => clearSelection(id)} /> : null}
                    {viewState ? (
                      <LiveViewStateChip label={viewState.label} onClear={() => clearLiveViewState(id)} />
                    ) : null}
                  </>
                ) : undefined
              }
              running={data.running && !openQuestion}
              onStop={chat.stop}
              placeholder={
                openQuestion
                  ? t("question.composer")
                  : chat.waitingApprovals.length > 0
                    ? t("composer.replyOrInstead")
                    : t("composer.reply")
              }
              autoFocus
            />
          )}
        </div>
      </main>
      <WorkChatAside
        key={id}
        conversationId={id}
        messages={data.messages}
        model={picker.model ?? data.conversation.model}
        previews={data.previews}
        startedHere={chat.startedHere}
      />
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

function CompareRow({ messages, conversationId }: { messages: Message[]; conversationId: string }) {
  const { t } = useI18n();
  const models = useModels();
  return (
    <div>
      <div className="row" style={{ gap: 8, margin: "0 0 12px" }}>
        <span className="tag">
          <ColumnsIcon size={12} />
          {t("chat.compareTitle")}
        </span>
        <span className="faint" style={{ fontSize: 12.5 }}>
          {t("chat.compareHelp")}
        </span>
      </div>
      <div className="compare-grid">
        {messages.map((message) => {
          const connection = models.data?.connections.find((item) => item.id === message.model?.connectionId);
          const chosen = message.chosen === true;
          return (
            <div
              key={message.id}
              className="card"
              style={{ padding: "16px 18px", display: "flex", flexDirection: "column", minWidth: 0 }}
            >
              <div className="row" style={{ gap: 8, marginBottom: 10 }}>
                {connection ? (
                  <ProviderLogo
                    provider={
                      message.model ? modelLogo(message.model.modelId, connection.provider) : connection.provider
                    }
                  />
                ) : null}
                <b style={{ fontWeight: 600, fontSize: 13.5 }} title={message.model?.modelId}>
                  {message.modelLabel
                    ? modelDisplayName(message.modelLabel, message.model?.modelId ?? message.modelLabel)
                    : null}
                </b>
                {connection ? <span className={`tag ${connection.kind}`}>{connection.label}</span> : null}
              </div>
              <div style={{ flex: 1 }}>
                <AssistantMessage message={message} compact />
              </div>
              {message.status !== "streaming" ? (
                <div className="row" style={{ marginTop: 10 }}>
                  <button
                    className={`btn sm${chosen ? " p" : ""}`}
                    onClick={() => void api.choose(conversationId, message.id)}
                    aria-pressed={chosen}
                  >
                    <CheckIcon size={14} />
                    {chosen ? t("chat.compareKept") : t("chat.continueWithThis")}
                  </button>
                  <span className="sp" />
                  <MessageTime iso={message.finishedAt ?? message.createdAt} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
