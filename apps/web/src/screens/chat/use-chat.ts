import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { modelDisplayName, type Message, type ModelOption, type TurnHintCode } from "@polen/shared";
import { pendingApprovals } from "../../components/approval-card.tsx";
import type { ComposerSubmit } from "../../components/composer.tsx";
import { defaultSelection, type PickerValue } from "../../components/model-picker.tsx";
import { ApiError, api } from "../../lib/api.ts";
import { downloadFile } from "../../lib/give-file.ts";
import { rememberSentMessages, useConversation } from "../../lib/conversation-stream.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { answerInWriting } from "../../lib/open-question.ts";
import { handoffText, pendingView, type PendingTurn } from "../../lib/pending-turn.ts";
import { keys, useModels, useSavePreferences } from "../../lib/queries.ts";
import { useStickToBottom } from "../../lib/stick-to-bottom.ts";
import { useConversationApprovals } from "../approvals/pending.ts";
import { useAttachFolder } from "../code/folder-attach.tsx";
import { useNoAi } from "../connect/no-ai.tsx";
import { useComposeLink } from "../home/compose-link.ts";
import {
  clearSelection,
  flushEdits,
  takeAskedText,
  useAskedText,
  usePendingSelection,
} from "../work/editable/editing-store.ts";
import { clearLiveViewState, sentLiveViewState, usePendingLiveViewState } from "../work/live-views/live-view-store.ts";
import { limitFallbacks } from "./limit.ts";
import { shareTargetOf } from "./share-target.ts";

export type ChatRow =
  | { kind: "user"; message: Message }
  | { kind: "assistant"; message: Message }
  | { kind: "compare"; messages: Message[] };

export function groupRows(messages: Message[]): ChatRow[] {
  const rows: ChatRow[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.role === "user") {
      rows.push({ kind: "user", message });
      continue;
    }
    if (message.compareGroup) {
      if (seen.has(message.compareGroup)) continue;
      seen.add(message.compareGroup);
      rows.push({ kind: "compare", messages: messages.filter((item) => item.compareGroup === message.compareGroup) });
      continue;
    }
    rows.push({ kind: "assistant", message });
  }
  return rows;
}

export function useChat(conversationId: string | undefined) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const conversation = useConversation(conversationId);
  const models = useModels();
  const savePreferences = useSavePreferences();
  const selection = usePendingSelection(conversationId ?? "");
  const askedText = useAskedText(conversationId ?? "");
  const { opening, shared } = useComposeLink();
  useEffect(() => {
    if (askedText && conversationId) takeAskedText(conversationId);
  }, [askedText, conversationId]);
  const viewState = usePendingLiveViewState(conversationId ?? "");
  const [picker, setPicker] = useState<PickerValue>({ model: null, effort: null, compareWith: null });
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const data = conversation.data;
  const waitingApprovals = useConversationApprovals(conversationId ?? "");
  const openQuestion = useMemo(
    () =>
      pendingApprovals(waitingApprovals, data?.approvals ?? [], new Set()).find(
        (approval) => approval.kind === "question",
      ) ?? null,
    [waitingApprovals, data?.approvals],
  );
  const offline = useOffline();
  const noAi = useNoAi().none;
  const folder = useAttachFolder(conversationId);
  const { away, scrollToBottom } = useStickToBottom(scroller, thread, data ? data.conversation.id : null);

  useEffect(() => {
    if (!data) return;
    setPicker((current) => {
      if (current.model) return current;
      return {
        model: data.conversation.model ?? defaultSelection(models.data?.models ?? []),
        effort: data.conversation.effort,
        compareWith: null,
      };
    });
  }, [data, models.data]);

  const rows = useMemo(() => groupRows(data?.messages ?? []), [data?.messages]);
  const lastAssistant = [...(data?.messages ?? [])].reverse().find((message) => message.role === "assistant");
  const limitHit = lastAssistant?.status === "error" && lastAssistant.errorCode === "limit_reached";
  const failedConnectionId = lastAssistant?.model?.connectionId ?? null;
  const fallbacks = useMemo(
    () => limitFallbacks(models.data?.models ?? [], models.data?.connections ?? [], failedConnectionId),
    [models.data, failedConnectionId],
  );
  const failedConnection = models.data?.connections.find((connection) => connection.id === failedConnectionId);

  useEffect(() => {
    if (limitHit) void client.invalidateQueries({ queryKey: keys.models });
  }, [limitHit, client]);

  if (conversation.isLoading) return { state: "loading" } as const;
  if (conversation.error instanceof ApiError && conversation.error.status === 404) return { state: "missing" } as const;
  if (offline && conversation.error instanceof ApiError && conversation.error.status === 0)
    return { state: "offline" } as const;
  if (conversation.error || !data)
    return { state: "error", error: conversation.error, retry: () => conversation.refetch() } as const;

  const id = data.conversation.id;
  const title = data.conversation.title || t("chat.untitled");
  const handoff = handoffText(location.state);
  const awaiting = pendingView(
    data.messages,
    id,
    pending ?? (handoff !== null ? { conversationId: id, text: handoff, after: 0 } : null),
  );
  const refresh = () => void client.invalidateQueries({ queryKey: keys.conversation(id) });

  const submit = async (input: ComposerSubmit) => {
    if (!picker.model) return;
    scrollToBottom();
    setPending({ conversationId: id, text: input.text, after: data.messages.length });
    try {
      await flushEdits(id);
      const sent = await api.send(id, {
        text: input.text,
        origin: input.origin,
        attachmentIds: input.attachments.map((attachment) => attachment.id),
        ...(selection ? { selection } : {}),
        ...(viewState ? { view: sentLiveViewState(viewState) } : {}),
        model: picker.model,
        effort: picker.effort,
        compareWith: picker.compareWith ?? undefined,
        tools: input.tools,
      });
      rememberSentMessages(client, id, sent);
    } catch (error) {
      setPending(null);
      throw error;
    }
    if (selection) clearSelection(id);
    if (viewState) clearLiveViewState(id, viewState.viewId);
    setPicker((current) => ({ ...current, compareWith: null }));
  };
  const say = (text: string) =>
    void submit({
      text,
      origin: "typed",
      attachments: [],
      tools: { webSearch: false, research: false },
    }).catch(() => undefined);

  const retry = async (message: Message, option?: ModelOption) => {
    await api.retry(
      id,
      message.id,
      option ? { connectionId: option.connectionId, modelId: option.modelId } : undefined,
    );
    if (option)
      setPicker({
        model: { connectionId: option.connectionId, modelId: option.modelId },
        effort: null,
        compareWith: null,
      });
    refresh();
  };

  const continueAfterLimit = async (option: ModelOption | null) => {
    if (!lastAssistant) return;
    const target = option ?? fallbacks[0];
    if (!option) await savePreferences.mutateAsync({ autoSwitch: true });
    if (target) await retry(lastAssistant, target);
  };

  const branch = async (message: Message) => {
    const result = await api.branch(id, message.id, t("chat.branchTitle", { title }));
    void client.invalidateQueries({ queryKey: keys.conversations("recent") });
    navigate(`/c/${result.conversation.id}`);
  };

  const markdownFile = () => {
    const text = data.messages
      .filter((message) => !message.compareGroup || message.chosen !== false)
      .map((message) => {
        const body = message.parts
          .filter((part) => part.type === "text")
          .map((part) => (part.type === "text" ? part.text : ""))
          .join("\n\n");
        const speaker = message.modelLabel
          ? modelDisplayName(message.modelLabel, message.model?.modelId ?? message.modelLabel)
          : t("app.name");
        return `## ${message.role === "user" ? "You" : speaker}\n\n${body}`;
      })
      .join("\n\n");
    const name = title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "chat";
    return new File([`# ${title}\n\n${text}\n`], `${name}.md`, { type: "text/markdown" });
  };

  const versionAt = (message: Message, role: "user" | "assistant") =>
    data.versions?.find((group) => group.messageId === message.id && group.role === role);
  const selectVersion = (groupId: string) => (index: number) =>
    void api.switchVersion(id, groupId, index).then(refresh, refresh);
  const editMessage = (message: Message) => async (text: string) => {
    await api.editMessage(id, message.id, text);
    refresh();
  };

  const userProps = (message: Message) => {
    const versions = versionAt(message, "user");
    return {
      onEdit: editMessage(message),
      versions,
      onSelectVersion: versions ? selectVersion(versions.id) : undefined,
      busy: data.running,
    };
  };

  const assistantProps = (message: Message) => {
    const versions = versionAt(message, "assistant");
    const latest = message.id === lastAssistant?.id;
    const free = !noAi && !data.running;
    return {
      versions,
      onSelectVersion: versions && !data.running ? selectVersion(versions.id) : undefined,
      onRetry: noAi ? undefined : (option?: ModelOption) => void retry(message, option),
      onBranch: () => void branch(message),
      onFeedback: (feedback: "up" | "down" | null) => void api.feedback(id, message.id, feedback),
      onDismissHint: (code: TurnHintCode) => void api.dismissHint(id, message.id, code).catch(() => undefined),
      onAsk: free ? say : undefined,
      onContinue: free && latest ? () => say(t("chat.stepLimitAsk")) : undefined,
      onNewChat: latest ? () => navigate("/") : undefined,
    };
  };

  const changePicker = (value: PickerValue) => {
    setPicker(value);
    if (value.model) void api.updateConversation(id, { model: value.model, effort: value.effort });
  };

  return {
    state: "ready",
    id,
    title,
    data,
    rows,
    awaiting,
    opening,
    shared,
    startedHere: handoff !== null,
    offline,
    noAi,
    folder,
    scroller,
    thread,
    away,
    scrollToBottom,
    picker,
    changePicker,
    models: models.data,
    waitingApprovals,
    openQuestion,
    send: openQuestion ? (input: ComposerSubmit) => answerQuestionInWriting(openQuestion.id, input.text) : submit,
    stop: () => void api.stop(id),
    askedText,
    selection,
    viewState,
    limit: limitHit && lastAssistant ? { message: lastAssistant, fallbacks, failed: failedConnection } : null,
    continueAfterLimit: (option: ModelOption | null) => void continueAfterLimit(option),
    userProps,
    assistantProps,
    markdownFile,
    exportMarkdown: () => downloadFile(markdownFile()),
    shareTarget: shareTargetOf(data.conversation, data.messages, title),
  } as const;
}

export type Chat = Extract<ReturnType<typeof useChat>, { state: "ready" }>;

async function answerQuestionInWriting(approvalId: string, text: string): Promise<void> {
  if (!text.trim()) throw new Error("question_answer_empty");
  await answerInWriting(approvalId, text);
}
