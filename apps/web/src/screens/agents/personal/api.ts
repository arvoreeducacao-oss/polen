import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AgentBubbleReaction,
  AgentBrowserFrame,
  AgentBrowserSession,
  agentSubjectLink,
  AgentTheme,
  agentThemeLink,
  AgentDone,
  AgentMailExchange,
  AgentSubject,
  AgentSubjectDetail,
  PersonalAgentState,
  type AgentBrowserInput,
  type AgentCardReaction,
  type AgentRunKind,
  type ReactToBubbleBody,
  type AnswerThemeProposalBody,
  type CreateAgentThemeBody,
  type UpdateAgentThemeBody,
  type CreateAgentSubjectBody,
  type UpdateAgentSubjectBody,
  type UpdatePersonalAgentBody,
} from "@polen/shared";
import { ApiError, request } from "../../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);

export const personalAgentKeys = {
  all: ["personal-agent"] as const,
  state: ["personal-agent", "state"] as const,
  subject: (id: string) => ["personal-agent", "subject", id] as const,
  mail: (id: string) => ["personal-agent-mail", id] as const,
  reactions: (conversationId: string) => ["personal-agent-reactions", conversationId] as const,
  browser: ["personal-agent", "browser"] as const,
  frame: (conversationId: string) => ["personal-agent", "browser", "frame", conversationId] as const,
};

const agentErrorCodes = ["agent_paused", "agent_cap_reached", "busy", "agent_not_scheduled"] as const;

export function agentErrorCode(error: unknown): (typeof agentErrorCodes)[number] | "unknown" {
  const code = error instanceof ApiError ? error.code : null;
  return agentErrorCodes.find((known) => known === code) ?? "unknown";
}

const suggestionPath = (id: string, action: string) => `/api/agent/suggestions/${encodeURIComponent(id)}/${action}`;

const themePath = (id: string) => `/api/agent/themes/${encodeURIComponent(id)}`;

const browserPath = (conversationId: string, rest: string) =>
  `/api/agent/browser/${encodeURIComponent(conversationId)}/${rest}`;

export const agentBrowserApi = {
  sessions: async () =>
    AgentBrowserSession.array().parse((await request<{ sessions: unknown }>("/api/agent/browser")).sessions),
  frame: async (conversationId: string) =>
    AgentBrowserFrame.parse((await request<{ frame: unknown }>(browserPath(conversationId, "frame"))).frame),
  hold: (conversationId: string) => request<{ ok: true }>(browserPath(conversationId, "hold"), { method: "POST" }),
  release: (conversationId: string) =>
    request<{ ok: true }>(browserPath(conversationId, "release"), { method: "POST" }),
  input: (conversationId: string, input: AgentBrowserInput) =>
    request<{ ok: true }>(browserPath(conversationId, "input"), { method: "POST", body: json(input) }),
};

export function useAgentBrowserSessions(enabled = true, every = 3_000) {
  return useQuery({
    queryKey: personalAgentKeys.browser,
    queryFn: agentBrowserApi.sessions,
    enabled,
    refetchInterval: every,
    retry: false,
  });
}

const reactionsIn = (response: { reactions: unknown }) => AgentBubbleReaction.array().parse(response.reactions);

export const personalAgentApi = {
  reactions: async (conversationId: string) =>
    reactionsIn(await request(`/api/agent/reactions/${encodeURIComponent(conversationId)}`)),
  reactToBubble: async (body: ReactToBubbleBody) =>
    reactionsIn(await request("/api/agent/reactions", { method: "PUT", body: json(body) })),
  typing: (conversationId: string) =>
    request<{ holding: boolean }>("/api/agent/typing", { method: "POST", body: json({ conversationId }) }),
  reactToCard: (approvalId: string, reaction: AgentCardReaction) =>
    request<{ approval: unknown }>(`/api/agent/approvals/${encodeURIComponent(approvalId)}/react`, {
      method: "POST",
      body: json({ reaction }),
    }),
  postAloneFrom: (approvalId: string) =>
    request<{ approval: unknown }>(`/api/agent/approvals/${encodeURIComponent(approvalId)}/post-alone`, {
      method: "POST",
    }),
  state: async () => PersonalAgentState.parse((await request<{ agent: unknown }>("/api/agent")).agent),
  update: async (body: UpdatePersonalAgentBody) =>
    PersonalAgentState.parse(
      (await request<{ agent: unknown }>("/api/agent", { method: "PATCH", body: json(body) })).agent,
    ),
  run: (kind: AgentRunKind) => request<{ ok: true }>("/api/agent/run", { method: "POST", body: json({ kind }) }),
  stop: (conversationId: string) =>
    request<{ ok: true }>("/api/agent/stop", { method: "POST", body: json({ conversationId }) }),
  createSubject: async (body: CreateAgentSubjectBody) =>
    AgentSubject.parse(
      (await request<{ subject: unknown }>("/api/agent/subjects", { method: "POST", body: json(body) })).subject,
    ),
  createTheme: async (body: CreateAgentThemeBody) =>
    AgentTheme.parse(
      (await request<{ theme: unknown }>("/api/agent/themes", { method: "POST", body: json(body) })).theme,
    ),
  updateTheme: async (id: string, body: UpdateAgentThemeBody) =>
    AgentTheme.parse((await request<{ theme: unknown }>(themePath(id), { method: "PATCH", body: json(body) })).theme),
  removeTheme: (id: string) => request<{ ok: true }>(themePath(id), { method: "DELETE" }),
  restoreTheme: async (id: string) =>
    AgentTheme.parse((await request<{ theme: unknown }>(`${themePath(id)}/restore`, { method: "POST" })).theme),
  answerThemes: async (id: string, body: AnswerThemeProposalBody) =>
    PersonalAgentState.parse(
      (
        await request<{ agent: unknown }>(`/api/agent/theme-proposals/${encodeURIComponent(id)}`, {
          method: "POST",
          body: json(body),
        })
      ).agent,
    ),
  startSuggestion: async (id: string) =>
    AgentSubject.parse((await request<{ subject: unknown }>(suggestionPath(id, "start"), { method: "POST" })).subject),
  dismissSuggestion: (id: string) => request<{ ok: true }>(suggestionPath(id, "dismiss"), { method: "POST" }),
  restoreSuggestion: (id: string) => request<{ ok: true }>(suggestionPath(id, "restore"), { method: "POST" }),
  subject: async (id: string) =>
    AgentSubjectDetail.parse(await request<unknown>(`/api/agent/subjects/${encodeURIComponent(id)}`)),
  subjectMail: async (id: string) =>
    AgentMailExchange.nullable().parse(
      (await request<{ exchange: unknown }>(`/api/agent/subjects/${encodeURIComponent(id)}/mail`)).exchange,
    ),
  updateSubject: async (id: string, body: UpdateAgentSubjectBody) =>
    AgentSubject.parse(
      (
        await request<{ subject: unknown }>(`/api/agent/subjects/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: json(body),
        })
      ).subject,
    ),
  undo: async (doneId: string) =>
    AgentDone.parse(
      (
        await request<{ done: unknown }>(`/api/agent/done/${encodeURIComponent(doneId)}`, {
          method: "PATCH",
          body: json({ undone: true }),
        })
      ).done,
    ),
};

export function usePersonalAgent() {
  return useQuery({
    queryKey: personalAgentKeys.state,
    queryFn: personalAgentApi.state,
    refetchInterval: (query) => ((query.state.data?.now.length ?? 0) > 0 ? 3000 : 15_000),
  });
}

export function useAgentSubject(id: string | undefined) {
  return useQuery({
    queryKey: personalAgentKeys.subject(id ?? "none"),
    queryFn: () => personalAgentApi.subject(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: 10_000,
  });
}

export function useSubjectMail(id: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: personalAgentKeys.mail(id ?? "none"),
    queryFn: () => personalAgentApi.subjectMail(id ?? ""),
    enabled: Boolean(id) && enabled,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
}

export function useAgentMutation<T, R>(action: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSettled: () => client.invalidateQueries({ queryKey: personalAgentKeys.all }),
  });
}

export function useBubbleReactions(conversationId: string) {
  const client = useQueryClient();
  const queryKey = personalAgentKeys.reactions(conversationId);
  const list = useQuery({ queryKey, queryFn: () => personalAgentApi.reactions(conversationId) });
  const react = useMutation({
    mutationFn: (body: Omit<ReactToBubbleBody, "conversationId">) =>
      personalAgentApi.reactToBubble({ ...body, conversationId }),
    onMutate: async ({ messageId, bubbleId, emoji }) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<AgentBubbleReaction[]>(queryKey, (current = []) => [
        ...current.filter((item) => item.messageId !== messageId || item.bubbleId !== bubbleId),
        ...(emoji === null ? [] : [{ messageId, bubbleId, emoji, at: new Date().toISOString() }]),
      ]);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return { reactions: list.data ?? [], react: react.mutate, failed: react.isError };
}

export function useUpdateAgent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: personalAgentApi.update,
    onSuccess: (state) => client.setQueryData(personalAgentKeys.state, state),
    onSettled: () => client.invalidateQueries({ queryKey: personalAgentKeys.all }),
  });
}

export function agentConversationPath(
  agent: Pick<PersonalAgentState, "homeConversationId" | "subjects" | "themes">,
  conversationId: string,
): string | null {
  if (agent.homeConversationId === conversationId) return "/agents";
  const subject = agent.subjects.find((item) => item.conversationId === conversationId);
  if (subject) return agentSubjectLink(subject.id);
  const theme = agent.themes.find((item) => item.conversationId === conversationId);
  return theme ? agentThemeLink(theme.id) : null;
}

export function useAgentConversationRoute(conversationId: string | undefined): string | null | undefined {
  const agent = useQuery({
    queryKey: personalAgentKeys.state,
    queryFn: personalAgentApi.state,
    staleTime: 60_000,
    retry: false,
    enabled: Boolean(conversationId),
  });
  if (!conversationId) return null;
  if (agent.isPending) return undefined;
  return agent.data ? agentConversationPath(agent.data, conversationId) : null;
}
