import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  type Approval,
  type ArtifactPreview,
  type ArtifactPreviewResult,
  bridgeToolName,
  type Conversation,
  type Message,
  type MessagePart,
  type MessageVersions,
  projectToolNames,
  startCodeWorkToolName,
  StreamEvent,
  type WaitingMac,
} from "@polen/shared";
import { ApiError, api } from "./api.ts";
import { forgetChatOffline, readChatOffline, saveChatOffline } from "./offline-store.ts";
import { keys } from "./queries.ts";

export type LivePreview = {
  toolCallId: string;
  messageId: string;
  preview: ArtifactPreview;
  result: ArtifactPreviewResult | null;
};

export type ConversationState = {
  conversation: Conversation;
  messages: Message[];
  running: boolean;
  approvals?: Approval[];
  versions?: MessageVersions[];
  savedOffline?: boolean;
  previews?: LivePreview[];
  macWaiting?: WaitingMac | null;
};

function applyPreview(
  previews: LivePreview[],
  event: Extract<StreamEvent, { type: "artifact_preview" }>,
): LivePreview[] {
  const existing = previews.find((entry) => entry.toolCallId === event.toolCallId);
  if (event.preview) {
    const artifactId = event.preview.artifactId;
    const others = previews.filter(
      (entry) =>
        entry.toolCallId !== event.toolCallId &&
        !(
          entry.result &&
          artifactId !== null &&
          (entry.result.artifactId === artifactId || entry.preview.artifactId === artifactId)
        ),
    );
    return [
      ...others,
      { toolCallId: event.toolCallId, messageId: event.messageId, preview: event.preview, result: null },
    ];
  }
  if (!existing) return previews;
  if (!event.result) return previews.filter((entry) => entry !== existing);
  return previews.map((entry) => (entry === existing ? { ...entry, result: event.result } : entry));
}

export async function loadConversation(id: string): Promise<ConversationState> {
  try {
    const state = await api.conversation(id);
    void saveChatOffline(state);
    return state;
  } catch (error) {
    if (error instanceof ApiError && error.status === 0) {
      const saved = await readChatOffline(id);
      if (saved) return { ...saved, running: false, savedOffline: true };
    }
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) void forgetChatOffline(id);
    throw error;
  }
}

export function opensCodeFolder(part: MessagePart): boolean {
  return part.type === "tool" && part.status === "done" && bridgeToolName(part.name) === startCodeWorkToolName;
}

export function movesChats(part: MessagePart): boolean {
  return part.type === "tool" && part.status === "done" && bridgeToolName(part.name) === projectToolNames.move;
}

export function applyEvent(state: ConversationState, event: StreamEvent): ConversationState {
  switch (event.type) {
    case "message": {
      const index = state.messages.findIndex((message) => message.id === event.message.id);
      const messages =
        index >= 0
          ? state.messages.map((message, position) => (position === index ? event.message : message))
          : [...state.messages, event.message];
      return { ...state, messages, running: messages.some((message) => message.status === "streaming") };
    }
    case "message_removed":
      return { ...state, messages: state.messages.filter((message) => message.id !== event.messageId) };
    case "part":
      return {
        ...state,
        ...(opensCodeFolder(event.part) ? { conversation: { ...state.conversation, kind: "code" as const } } : {}),
        messages: state.messages.map((message) => {
          if (message.id !== event.messageId) return message;
          const parts = [...message.parts];
          parts[event.index] = event.part;
          return { ...message, parts };
        }),
      };
    case "delta":
      return {
        ...state,
        messages: state.messages.map((message) => {
          if (message.id !== event.messageId) return message;
          const parts = [...message.parts];
          const current = parts[event.index];
          if (current && (current.type === "text" || current.type === "reasoning")) {
            parts[event.index] = { ...current, text: current.text + event.text };
          }
          return { ...message, parts };
        }),
      };
    case "usage":
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === event.messageId ? { ...message, usage: event.usage } : message,
        ),
      };
    case "done":
      return {
        ...state,
        previews: state.previews?.filter((entry) => entry.messageId !== event.messageId || entry.result !== null),
        running: state.messages.some((message) => message.id !== event.messageId && message.status === "streaming"),
        messages: state.messages.map((message) =>
          message.id === event.messageId ? { ...message, status: event.status, errorCode: event.errorCode } : message,
        ),
      };
    case "title":
      return { ...state, conversation: { ...state.conversation, title: event.title } };
    case "approval": {
      const others = (state.approvals ?? []).filter((approval) => approval.id !== event.approval.id);
      return { ...state, approvals: [...others, event.approval] };
    }
    case "artifact_preview":
      return { ...state, previews: applyPreview(state.previews ?? [], event) };
    case "mac_waiting":
      return { ...state, macWaiting: event.mac };
  }
}

export function referencesMissingMessage(state: ConversationState, event: StreamEvent): boolean {
  switch (event.type) {
    case "delta":
    case "part":
    case "usage":
    case "done":
      return !state.messages.some((message) => message.id === event.messageId);
    default:
      return false;
  }
}

export function mergeSentMessages(state: ConversationState, sent: Message[]): ConversationState {
  const cachedById = new Map(state.messages.map((message) => [message.id, message]));
  const missing = sent.filter((message) => !cachedById.has(message.id));
  if (missing.length === 0) return state;
  const sentIds = new Set(sent.map((message) => message.id));
  return {
    ...state,
    messages: [
      ...state.messages.filter((message) => !sentIds.has(message.id)),
      ...sent.map((message) => cachedById.get(message.id) ?? message),
    ],
    running: state.running || missing.some((message) => message.status === "streaming"),
  };
}

export function rememberSentMessages(
  client: QueryClient,
  id: string,
  sent: { user: Message; assistants: Message[] },
): void {
  client.setQueryData<ConversationState>(keys.conversation(id), (state) =>
    state ? mergeSentMessages(state, [sent.user, ...sent.assistants]) : state,
  );
}

export function keepStreamOnlyState(
  loaded: ConversationState,
  cached: ConversationState | undefined,
): ConversationState {
  if (!cached) return loaded;
  const streaming = new Set(
    loaded.messages.filter((message) => message.status === "streaming").map((message) => message.id),
  );
  const approvals = cached.approvals?.filter((approval) => approval.status !== "pending" || loaded.running);
  const previews = cached.previews?.filter((entry) => entry.result !== null || streaming.has(entry.messageId));
  return {
    ...loaded,
    ...(approvals?.length ? { approvals } : {}),
    ...(previews?.length ? { previews } : {}),
  };
}

export async function loadConversationKeepingStreamState(id: string, client: QueryClient): Promise<ConversationState> {
  const loaded = await loadConversation(id);
  return keepStreamOnlyState(loaded, client.getQueryData<ConversationState>(keys.conversation(id)));
}

export const streamSilenceLimitMs = 35_000;

type ConversationStream = { close: () => void };

type SharedStream = { connection: ConversationStream; subscribers: number };

const openStreams = new WeakMap<QueryClient, Map<string, SharedStream>>();

function reloadConversation(client: QueryClient, id: string) {
  const queryKey = keys.conversation(id);
  void client.cancelQueries({ queryKey }).then(() => client.invalidateQueries({ queryKey }));
}

function handleStreamEvent(id: string, client: QueryClient, event: StreamEvent) {
  const queryKey = keys.conversation(id);
  const cached = client.getQueryData<ConversationState>(queryKey);
  const missingMessage = cached !== undefined && referencesMissingMessage(cached, event);
  client.setQueryData<ConversationState>(queryKey, (state) => (state ? applyEvent(state, event) : state));
  if (event.type === "done") {
    const settled = !client.getQueryData<ConversationState>(queryKey)?.running;
    if (settled || missingMessage || client.isFetching({ queryKey }) > 0) reloadConversation(client, id);
  } else if (missingMessage) {
    void client.invalidateQueries({ queryKey }, { cancelRefetch: false });
  }
  if (event.type === "title" || event.type === "done") {
    void client.invalidateQueries({ queryKey: ["conversations"] });
  }
  if (event.type === "done") void client.invalidateQueries({ queryKey: keys.models });
  if (event.type === "part" && movesChats(event.part)) {
    void client.invalidateQueries({ queryKey: ["projects"] });
    void client.invalidateQueries({ queryKey: ["conversations"] });
  }
  if (event.type === "part" && opensCodeFolder(event.part)) {
    void client.invalidateQueries({ queryKey: ["code"] });
  }
}

function openStream(id: string, client: QueryClient): ConversationStream {
  let source: EventSource;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;

  const restartSilenceTimer = () => {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(reconnect, streamSilenceLimitMs);
  };

  const connect = () => {
    source = new EventSource(`/api/conversations/${id}/stream`);
    source.onmessage = (message) => {
      restartSilenceTimer();
      const parsed = StreamEvent.safeParse(JSON.parse(message.data as string));
      if (parsed.success) handleStreamEvent(id, client, parsed.data);
    };
    source.addEventListener("ready", () => {
      restartSilenceTimer();
      void client.invalidateQueries({ queryKey: keys.conversation(id) });
    });
    source.addEventListener("ping", restartSilenceTimer);
    restartSilenceTimer();
  };

  const reconnect = () => {
    source.close();
    connect();
  };

  connect();
  return {
    close: () => {
      clearTimeout(silenceTimer);
      source.close();
    },
  };
}

export function subscribeToConversation(id: string, client: QueryClient): () => void {
  const streams = openStreams.get(client) ?? new Map<string, SharedStream>();
  openStreams.set(client, streams);
  const stream = streams.get(id) ?? { connection: openStream(id, client), subscribers: 0 };
  stream.subscribers += 1;
  streams.set(id, stream);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stream.subscribers -= 1;
    if (stream.subscribers > 0) return;
    stream.connection.close();
    streams.delete(id);
  };
}

export function useConversation(id: string | undefined) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: keys.conversation(id ?? "none"),
    queryFn: () => loadConversationKeepingStreamState(id ?? "", client),
    enabled: Boolean(id),
    retryOnMount: false,
  });

  useEffect(() => {
    if (!id) return;
    return subscribeToConversation(id, client);
  }, [id, client]);

  return query;
}
