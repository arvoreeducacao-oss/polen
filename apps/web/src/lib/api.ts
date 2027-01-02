import type {
  AnswerQuestionsBody,
  Approval,
  ApprovalDecision,
  Connection,
  Conversation,
  ListedConversation,
  CreateConnectionBody,
  DesktopApprovals,
  DetectedPlan,
  Effort,
  FileCover,
  FileKind,
  LibraryFile,
  Message,
  MessageVersions,
  ModelOption,
  ModelSelection,
  NewChatModel,
  PlanLogin,
  PlanLoginProvider,
  RelayBrowserLink,
  RelayBrowserLinkBody,
  RelayLinkBody,
  RelayLinkStatus,
  SendMessageBody,
  TurnHintCode,
  UpdateConnectionBody,
  WaitingMac,
} from "@polen/shared";
import {
  answeredByGateway,
  answeredByHeader,
  computerUpdatePath,
  ComputerChange,
  ComputerVersion,
  computerChangePath,
  computerVersionPath,
  DesktopReleaseStatus,
  PhoneAppStatus,
  phoneAppPath,
  requestMarkerHeader,
  requestMarkerValue,
  signInTarget,
  WebSessionList,
} from "@polen/shared";
import { computerStateOf, setComputerState, startingWaitMs, waitForComputer } from "./computer.ts";
import { clearOfflineCopies } from "./offline-store.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function goToSignIn(signIn: string | null): void {
  if (!signIn || !signIn.startsWith("/gateway/")) return;
  const next = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`${signIn}?next=${encodeURIComponent(next)}`);
}

export async function request<T>(
  path: string,
  init: RequestInit = {},
  options: { waitsForComputer?: boolean } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set(requestMarkerHeader, requestMarkerValue);
  if (init.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
  const method = (init.method ?? "GET").toUpperCase();
  const waits = options.waitsForComputer ?? (method === "GET" || method === "HEAD");
  const deadline = Date.now() + startingWaitMs;
  for (;;) {
    let response: Response;
    try {
      response = await fetch(path, { ...init, headers, credentials: "same-origin" });
    } catch {
      throw new ApiError(0, "offline");
    }
    if (!response.ok) {
      if (response.status === 401) {
        await clearOfflineCopies();
        goToSignIn(signInTarget((name) => response.headers.get(name)));
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      const code = body.error ?? "unknown";
      const computer = computerStateOf(code);
      if (computer) setComputerState(computer);
      const left = deadline - Date.now();
      if (computer === "starting" && waits && left > 0 && (await waitForComputer(left))) continue;
      throw new ApiError(response.status, code);
    }
    if (response.headers.get(answeredByHeader) !== answeredByGateway) setComputerState("ready");
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}

const json = (body: unknown) => JSON.stringify(body);

export type Preferences = {
  theme: "light" | "dark" | "system";
  motion: "system" | "reduced" | "full";
  locale: "en" | "pt-BR" | "auto";
  name: string;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  autoSwitch: boolean;
  quickAskShortcut: string;
};

export const api = {
  me: () =>
    request<{
      mode: "local" | "server";
      connections: number;
      person?: { sub: string } | null;
      companyOrigin?: string | null;
    }>("/api/me"),
  connections: () => request<{ connections: Connection[] }>("/api/connections"),
  createConnection: (body: CreateConnectionBody) =>
    request<{ connection: Connection }>("/api/connections", { method: "POST", body: json(body) }),
  updateConnection: (id: string, body: UpdateConnectionBody) =>
    request<{ connection: Connection }>(`/api/connections/${id}`, { method: "PATCH", body: json(body) }),
  checkConnection: (id: string) =>
    request<{ connection: Connection }>(`/api/connections/${id}/check`, { method: "POST" }),
  removeConnection: (id: string) => request<{ ok: true }>(`/api/connections/${id}`, { method: "DELETE" }),
  reorderConnections: (ids: string[]) =>
    request<{ connections: Connection[] }>("/api/connections/order", { method: "PUT", body: json({ ids }) }),
  detectPlans: () => request<{ plans: DetectedPlan[] }>("/api/plans/detect"),
  planLogins: () => request<{ logins: PlanLogin[] }>("/api/plans/login"),
  startPlanLogin: (provider: PlanLoginProvider) =>
    request<{ login: PlanLogin }>(`/api/plans/${provider}/login`, { method: "POST" }),
  submitPlanLoginCode: (provider: PlanLoginProvider, code: string) =>
    request<{ login: PlanLogin }>(`/api/plans/${provider}/login/code`, { method: "POST", body: json({ code }) }),
  cancelPlanLogin: (provider: PlanLoginProvider) =>
    request<{ login: PlanLogin }>(`/api/plans/${provider}/login`, { method: "DELETE" }),
  models: () => request<{ models: ModelOption[]; connections: Connection[]; newChat?: NewChatModel }>("/api/models"),
  conversations: (params: { projectId?: string; kind?: "chat" | "code"; archived?: boolean; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.projectId) query.set("projectId", params.projectId);
    if (params.kind) query.set("kind", params.kind);
    if (params.archived) query.set("archived", "true");
    if (params.limit) query.set("limit", String(params.limit));
    return request<{ conversations: Conversation[] }>(`/api/conversations?${query.toString()}`);
  },
  conversationsAtAGlance: (limit: number) =>
    request<{ conversations: ListedConversation[] }>(`/api/conversations?glance=true&limit=${limit}`),
  createConversation: (body: {
    kind?: "chat" | "code";
    projectId?: string;
    model?: ModelSelection;
    effort?: Effort;
    incognito?: boolean;
  }) => request<{ conversation: Conversation }>("/api/conversations", { method: "POST", body: json(body) }),
  conversation: (id: string) =>
    request<{
      conversation: Conversation;
      messages: Message[];
      versions?: MessageVersions[];
      running: boolean;
      macWaiting?: WaitingMac | null;
    }>(`/api/conversations/${id}`),
  editMessage: (id: string, messageId: string, text: string) =>
    request<{ ok: true }>(`/api/conversations/${id}/messages/${messageId}/edit`, {
      method: "POST",
      body: json({ text }),
    }),
  switchVersion: (id: string, groupId: string, index: number) =>
    request<{ ok: true }>(`/api/conversations/${id}/versions/${groupId}`, { method: "POST", body: json({ index }) }),
  updateConversation: (
    id: string,
    body: Partial<{
      title: string;
      pinned: boolean;
      archived: boolean;
      model: ModelSelection;
      effort: Effort | null;
      projectId: string | null;
    }>,
  ) => request<{ conversation: Conversation }>(`/api/conversations/${id}`, { method: "PATCH", body: json(body) }),
  deleteConversation: (id: string) => request<{ ok: true }>(`/api/conversations/${id}`, { method: "DELETE" }),
  files: (params: { query?: string; kind?: FileKind } = {}) => {
    const query = new URLSearchParams();
    if (params.query) query.set("query", params.query);
    if (params.kind) query.set("kind", params.kind);
    return request<{ files: LibraryFile[] }>(`/api/files?${query.toString()}`);
  },
  send: (id: string, body: Partial<SendMessageBody> & { text: string }) =>
    request<{ user: Message; assistants: Message[] }>(`/api/conversations/${id}/messages`, {
      method: "POST",
      body: json(body),
    }),
  stop: (id: string) => request<{ ok: true }>(`/api/conversations/${id}/stop`, { method: "POST" }),
  unqueue: (id: string, messageId: string) =>
    request<{ ok: true }>(`/api/conversations/${id}/queue/${messageId}`, { method: "DELETE" }),
  retry: (id: string, messageId: string, model?: ModelSelection) =>
    request<{ ok: true }>(`/api/conversations/${id}/messages/${messageId}/retry`, {
      method: "POST",
      body: json(model ? { model } : {}),
    }),
  search: (query: string) =>
    request<{ results: { conversation: Conversation; snippet: string | null }[] }>(
      `/api/conversations/search?q=${encodeURIComponent(query)}`,
    ),
  dismissHint: (id: string, messageId: string, code: TurnHintCode) =>
    request<{ ok: true }>(`/api/conversations/${id}/messages/${messageId}/hints/dismiss`, {
      method: "POST",
      body: json({ code }),
    }),
  feedback: (id: string, messageId: string, feedback: "up" | "down" | null) =>
    request<{ ok: true }>(`/api/conversations/${id}/messages/${messageId}/feedback`, {
      method: "POST",
      body: json({ feedback }),
    }),
  branch: (id: string, messageId: string, title: string) =>
    request<{ conversation: Conversation }>(`/api/conversations/${id}/messages/${messageId}/branch`, {
      method: "POST",
      body: json({ title }),
    }),
  choose: (id: string, messageId: string) =>
    request<{ ok: true }>(`/api/conversations/${id}/messages/${messageId}/choose`, { method: "POST" }),
  upload: (file: File) => {
    const form = new FormData();
    form.set("file", file);
    return request<{ file: { id: string; name: string; mime: string; size: number } }>(
      "/api/files",
      { method: "POST", body: form },
      { waitsForComputer: true },
    );
  },
  fileCover: (id: string) => request<{ cover: FileCover }>(`/api/files/${encodeURIComponent(id)}/cover`),
  pendingApprovals: () => request<{ approvals: Approval[] }>("/api/approvals"),
  relayApprovals: () => request<{ desktops: DesktopApprovals[] }>("/api/relay/approvals"),
  decideRelayed: (device: string, id: string, decision: ApprovalDecision) =>
    request<{ ok: true }>(`/api/relay/approvals/${device}/${id}`, { method: "POST", body: json({ decision }) }),
  relayDevices: () => request<{ devices: { id: string; name: string; createdAt: string }[] }>("/gateway/relay/devices"),
  linkDevice: (name: string) =>
    request<{ device: { id: string; name: string; createdAt: string }; token: string }>("/gateway/relay/devices", {
      method: "POST",
      body: json({ name }),
    }),
  unlinkDevice: (id: string) => request<{ ok: true }>(`/gateway/relay/devices/${id}`, { method: "DELETE" }),
  relayLink: () => request<{ link: RelayLinkStatus }>("/api/relay/link"),
  saveRelayLink: (body: RelayLinkBody) =>
    request<{ link: RelayLinkStatus }>("/api/relay/link", { method: "PUT", body: json(body) }),
  removeRelayLink: () => request<{ link: RelayLinkStatus }>("/api/relay/link", { method: "DELETE" }),
  startBrowserLink: (body: RelayBrowserLinkBody) =>
    request<{ browserLink: RelayBrowserLink }>("/api/relay/browser-link", { method: "POST", body: json(body) }),
  cancelBrowserLink: () => request<{ link: RelayLinkStatus }>("/api/relay/browser-link", { method: "DELETE" }),
  phoneApp: async () => PhoneAppStatus.parse(await request<unknown>(phoneAppPath)).phoneApp,
  pushKey: () => request<{ publicKey: string }>("/gateway/push"),
  sessions: async () => WebSessionList.parse(await request("/gateway/sessions")).sessions,
  computerVersion: async () => ComputerVersion.parse(await request(computerVersionPath)),
  computerChange: async () => ComputerChange.parse(await request(computerChangePath)),
  updateComputer: () => request<{ updating: boolean }>(computerUpdatePath, { method: "POST" }),
  desktopRelease: async () => DesktopReleaseStatus.parse(await request("/api/desktop-release")).latest,
  endSession: (id: string) =>
    request<{ ok: true }>(`/gateway/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  signOutEverywhere: () => request<{ ok: true }>("/gateway/sessions/sign-out-everywhere", { method: "POST" }),
  subscribePush: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    request<{ ok: true }>("/gateway/push/subscriptions", { method: "POST", body: json(subscription) }),
  unsubscribePush: (endpoint: string) =>
    request<{ ok: true }>("/gateway/push/subscriptions", { method: "DELETE", body: json({ endpoint }) }),
  approvals: (conversationId: string) =>
    request<{ approvals: Approval[] }>(`/api/approvals/conversation/${conversationId}`),
  decideApproval: (id: string, decision: ApprovalDecision, choice?: string) =>
    request<{ approval: Approval }>(`/api/approvals/${id}`, {
      method: "POST",
      body: json({ decision, ...(choice === undefined ? {} : { choice }) }),
    }),
  answerQuestions: (approvalId: string, body: AnswerQuestionsBody) =>
    request<{ ok: true }>(`/api/questions/${encodeURIComponent(approvalId)}/answers`, {
      method: "POST",
      body: json(body),
    }),
  preferences: () => request<{ preferences: Preferences }>("/api/settings/preferences"),
  savePreferences: (patch: Partial<Preferences>) =>
    request<{ preferences: Preferences }>("/api/settings/preferences", { method: "PUT", body: json(patch) }),
};
