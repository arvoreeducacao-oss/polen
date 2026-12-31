import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  AgentApiKeys,
  AgentComputerAnswer,
  AgentDriveFolder,
  AgentSlackChannel,
  AgentSlackChannels,
  AgentWebhook,
  AgentWebhookTestResult,
  AgentWhatsappAnswer,
  CompanyAgent,
  CompanyAgents,
  CreatedAgentApiKey,
  CreatedAgentWebhook,
  AgentModelChoices,
  MyCompanyAgent,
  MyCompanyAgents,
  AgentApiKey,
  type AgentModelChoice,
  type AgentSlackChannelMode,
  type AgentWebhookEvent,
  type AgentWebhookFormat,
  type AgentWhatsapp,
  type AgentComputer,
  type CompanyAgentMember,
  type CompanyAgentPolicy,
  type CompanyAgentStatus,
  type ManagedCompanyConnector,
} from "@polen/shared";
import { request } from "../../lib/api.ts";
import { companyApi, companyKeys, companyPath, usesSimulatedCompany } from "../company/api.ts";
import { useCompanyMe } from "../company/queries.ts";
import type { AgentView } from "./model.ts";
import { simulatedAgentsApi, simulatedTeamAgentsApi } from "./simulated.ts";

export type NewAgent = { slug: string; name: string; description: string; dailyCapMicros: number };

export type AgentChange = {
  name?: string;
  description?: string;
  instructions?: string;
  dailyCapMicros?: number;
  status?: CompanyAgentStatus;
  groupIds?: string[];
  policy?: Partial<CompanyAgentPolicy>;
  connectionId?: string | null;
  modelId?: string | null;
};

export type AgentMembersChange = { put: CompanyAgentMember[]; remove: string[] };

export type ChannelChange = { mode?: AgentSlackChannelMode; enabled?: boolean };
export type NewChannel = { channelId: string; mode: AgentSlackChannelMode; enabled: boolean };
export type WebhookInput = { url: string; events: AgentWebhookEvent[]; format?: AgentWebhookFormat };
export type WhatsappInput = {
  phoneNumberId: string;
  displayPhone: string;
  accessToken?: string;
  appSecret?: string;
  allowedSenders: string[];
  anyone: boolean;
  enabled: boolean;
};

export type AgentScope = "admin" | "team";

export type AgentAnswer = CompanyAgent | MyCompanyAgent;

export type AgentsApi = {
  list: () => Promise<CompanyAgent[]>;
  mine: () => Promise<MyCompanyAgents["agents"]>;
  create: (body: NewAgent) => Promise<CompanyAgent>;
  update: (agentId: string, body: AgentChange) => Promise<AgentAnswer>;
  changeMembers: (agentId: string, change: AgentMembersChange) => Promise<CompanyAgent>;
  putSkills: (agentId: string, skillIds: string[]) => Promise<AgentAnswer>;
  models: (agentId: string) => Promise<AgentModelChoice[]>;
  channels: (agentId: string) => Promise<AgentSlackChannel[]>;
  linkChannel: (agentId: string, body: NewChannel) => Promise<AgentSlackChannel>;
  updateChannel: (agentId: string, channelId: string, change: ChannelChange) => Promise<AgentSlackChannel>;
  unlinkChannel: (agentId: string, channelId: string) => Promise<void>;
  apiKeys: (agentId: string) => Promise<AgentApiKey[]>;
  createApiKey: (agentId: string, name: string) => Promise<CreatedAgentApiKey>;
  revokeApiKey: (agentId: string, keyId: string) => Promise<AgentApiKey>;
  webhook: (agentId: string) => Promise<AgentWebhook | null>;
  putWebhook: (agentId: string, body: WebhookInput) => Promise<CreatedAgentWebhook>;
  removeWebhook: (agentId: string) => Promise<void>;
  testWebhook: (agentId: string) => Promise<AgentWebhookTestResult>;
  whatsapp: (agentId: string) => Promise<AgentWhatsapp | null>;
  putWhatsapp: (agentId: string, body: WhatsappInput) => Promise<AgentWhatsapp>;
  removeWhatsapp: (agentId: string) => Promise<void>;
  computer: (agentId: string) => Promise<AgentComputerAnswer>;
  putComputer: (agentId: string, body: AgentComputer) => Promise<AgentComputerAnswer>;
  putDriveFolder: (agentId: string, folderId: string | null) => Promise<AgentDriveFolder>;
};

const agentsPath = `${companyPath}/admin/agents`;
const myAgentsPath = `${companyPath}/me/agents`;
const json = (body: unknown) => JSON.stringify(body);
const id = (value: string) => encodeURIComponent(value);

function httpAgentsApi(scope: AgentScope): AgentsApi {
  const one = (agentId: string) => `${scope === "admin" ? agentsPath : myAgentsPath}/${id(agentId)}`;
  const answer = (value: unknown): AgentAnswer =>
    scope === "admin" ? CompanyAgent.parse(value) : MyCompanyAgent.parse(value);
  return {
    list: async () => CompanyAgents.parse(await request(agentsPath)).agents,
    mine: async () => MyCompanyAgents.parse(await request(`${companyPath}/me/agents`)).agents,
    create: async (body) => CompanyAgent.parse(await request(agentsPath, { method: "POST", body: json(body) })),
    update: async (agentId, body) => answer(await request(one(agentId), { method: "PATCH", body: json(body) })),
    changeMembers: async (agentId, change) =>
      CompanyAgent.parse(await request(`${agentsPath}/${id(agentId)}/members`, { method: "POST", body: json(change) })),
    putSkills: async (agentId, skillIds) =>
      answer(await request(`${one(agentId)}/skills`, { method: "PUT", body: json({ skillIds }) })),
    models: async (agentId) => AgentModelChoices.parse(await request(`${one(agentId)}/models`)).models,
    channels: async (agentId) => AgentSlackChannels.parse(await request(`${one(agentId)}/slack-channels`)).channels,
    linkChannel: async (agentId, body) =>
      AgentSlackChannel.parse(await request(`${one(agentId)}/slack-channels`, { method: "POST", body: json(body) })),
    updateChannel: async (agentId, channelId, change) =>
      AgentSlackChannel.parse(
        await request(`${one(agentId)}/slack-channels/${id(channelId)}`, {
          method: "PATCH",
          body: json(change),
        }),
      ),
    unlinkChannel: async (agentId, channelId) => {
      await request(`${one(agentId)}/slack-channels/${id(channelId)}`, { method: "DELETE" });
    },
    apiKeys: async (agentId) => AgentApiKeys.parse(await request(`${one(agentId)}/api-keys`)).keys,
    createApiKey: async (agentId, name) =>
      CreatedAgentApiKey.parse(await request(`${one(agentId)}/api-keys`, { method: "POST", body: json({ name }) })),
    revokeApiKey: async (agentId, keyId) =>
      AgentApiKey.parse(await request(`${one(agentId)}/api-keys/${id(keyId)}`, { method: "DELETE" })),
    webhook: async (agentId) => {
      const answer = (await request<{ webhook: unknown }>(`${one(agentId)}/webhook`)).webhook;
      return answer ? AgentWebhook.parse(answer) : null;
    },
    putWebhook: async (agentId, body) =>
      CreatedAgentWebhook.parse(await request(`${one(agentId)}/webhook`, { method: "PUT", body: json(body) })),
    removeWebhook: async (agentId) => {
      await request(`${one(agentId)}/webhook`, { method: "DELETE" });
    },
    testWebhook: async (agentId) =>
      AgentWebhookTestResult.parse(await request(`${one(agentId)}/webhook/test`, { method: "POST" })),
    whatsapp: async (agentId) => AgentWhatsappAnswer.parse(await request(`${one(agentId)}/whatsapp`)).whatsapp,
    putWhatsapp: async (agentId, body) =>
      AgentWhatsappAnswer.parse(await request(`${one(agentId)}/whatsapp`, { method: "PUT", body: json(body) }))
        .whatsapp as AgentWhatsapp,
    removeWhatsapp: async (agentId) => {
      await request(`${one(agentId)}/whatsapp`, { method: "DELETE" });
    },
    putDriveFolder: async (agentId, folderId) =>
      AgentDriveFolder.parse(
        await request(`${one(agentId)}/drive-folder`, { method: "PUT", body: json({ folderId }) }),
      ),
    computer: async (agentId) => AgentComputerAnswer.parse(await request(`${agentsPath}/${id(agentId)}/computer`)),
    putComputer: async (agentId, body) =>
      AgentComputerAnswer.parse(
        await request(`${agentsPath}/${id(agentId)}/computer`, { method: "PUT", body: json(body) }),
      ),
  };
}

const adminAgentsApi: AgentsApi = usesSimulatedCompany ? simulatedAgentsApi : httpAgentsApi("admin");
const teamAgentsApi: AgentsApi = usesSimulatedCompany ? simulatedTeamAgentsApi : httpAgentsApi("team");

export const agentsApi = adminAgentsApi;

export function useAgentScope(): AgentScope {
  return useCompanyMe().data?.person.role === "admin" ? "admin" : "team";
}

function useScopedAgentsApi(): AgentsApi {
  return useAgentScope() === "admin" ? adminAgentsApi : teamAgentsApi;
}

export const agentKeys = { all: ["agents"] as const, mine: ["agents", "mine"] as const };

export type AgentAccess = { ready: boolean; admin: boolean; allowed: boolean };

function useMyAgents(enabled: boolean): UseQueryResult<AgentView[]> {
  return useQuery({
    queryKey: agentKeys.mine,
    queryFn: agentsApi.mine,
    enabled,
    staleTime: 60_000,
    select: (agents): AgentView[] => agents,
  });
}

export function useAgentAccess(): AgentAccess {
  const me = useCompanyMe();
  const admin = me.data?.person.role === "admin";
  const inCompany = Boolean(me.data);
  const mine = useMyAgents(inCompany && !admin);
  const member = (mine.data?.length ?? 0) > 0;
  return { ready: !me.isLoading && !mine.isLoading, admin, allowed: admin || member };
}

function withMyRole(agents: CompanyAgent[], email: string): AgentView[] {
  const mine = email.toLowerCase();
  return agents.map((agent) => ({
    ...agent,
    myRole: agent.members.find((member) => member.email.toLowerCase() === mine)?.role ?? null,
  }));
}

export function useAgents(): UseQueryResult<AgentView[]> {
  const me = useCompanyMe();
  const admin = me.data?.person.role === "admin";
  const email = me.data?.person.email ?? "";
  const all = useQuery({
    queryKey: agentKeys.all,
    queryFn: agentsApi.list,
    enabled: admin,
    staleTime: 15_000,
    select: (agents) => withMyRole(agents, email),
  });
  const mine = useMyAgents(Boolean(me.data) && !admin);
  return admin ? all : mine;
}

export function useAgentConnectors(enabled: boolean) {
  return useQuery({ queryKey: companyKeys.managedConnectors, queryFn: companyApi.managedConnectors, enabled });
}

function useKeepAgent() {
  const client = useQueryClient();
  return (agent: AgentAnswer) => {
    if ("myRole" in agent) {
      client.setQueryData<MyCompanyAgent[]>(agentKeys.mine, (current) =>
        current?.map((item) => (item.id === agent.id ? agent : item)),
      );
      return;
    }
    client.setQueryData<CompanyAgent[]>(agentKeys.all, (current) => {
      if (!current) return [agent];
      return current.some((item) => item.id === agent.id)
        ? current.map((item) => (item.id === agent.id ? agent : item))
        : [...current, agent];
    });
  };
}

export function useCreateAgent() {
  const keep = useKeepAgent();
  return useMutation({ mutationFn: agentsApi.create, onSuccess: keep });
}

export function useUpdateAgent(agentId: string) {
  const api = useScopedAgentsApi();
  const keep = useKeepAgent();
  return useMutation({ mutationFn: (change: AgentChange) => api.update(agentId, change), onSuccess: keep });
}

export function useAgentModels(agent: AgentView) {
  const api = useScopedAgentsApi();
  return useQuery({
    queryKey: ["agents", agent.id, "models", agent.connectionId] as const,
    queryFn: () => api.models(agent.id),
    enabled: agent.connectionId !== null,
  });
}

export function useChangeAgentMembers(agentId: string) {
  const keep = useKeepAgent();
  return useMutation({
    mutationFn: (change: AgentMembersChange) => agentsApi.changeMembers(agentId, change),
    onSuccess: keep,
  });
}

export function useLinkAgentConnector(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ connector, linked }: { connector: ManagedCompanyConnector; linked: boolean }) => {
      const current = connector.agentIds ?? [];
      const agentIds = linked ? [...new Set([...current, agentId])] : current.filter((item) => item !== agentId);
      return companyApi.updateManagedConnector(connector.id, { agentIds });
    },
    onSuccess: (next) =>
      client.setQueryData<ManagedCompanyConnector[]>(companyKeys.managedConnectors, (current) =>
        current?.map((item) => (item.id === next.id ? next : item)),
      ),
  });
}

export function useAgentSkills(agentId: string) {
  const api = useScopedAgentsApi();
  const keep = useKeepAgent();
  return useMutation({ mutationFn: (skillIds: string[]) => api.putSkills(agentId, skillIds), onSuccess: keep });
}

function useRefreshAgents() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: agentKeys.all });
  };
}

export function useAgentDriveFolder(agentId: string) {
  const api = useScopedAgentsApi();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (folderId: string | null) => api.putDriveFolder(agentId, folderId),
    onSuccess: refresh,
  });
}

export function useLinkChannel(agentId: string) {
  const api = useScopedAgentsApi();
  const refresh = useRefreshAgents();
  return useMutation({ mutationFn: (body: NewChannel) => api.linkChannel(agentId, body), onSuccess: refresh });
}

export function useUpdateChannel(agentId: string) {
  const api = useScopedAgentsApi();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: ({ channelId, change }: { channelId: string; change: ChannelChange }) =>
      api.updateChannel(agentId, channelId, change),
    onSuccess: refresh,
  });
}

export function useUnlinkChannel(agentId: string) {
  const api = useScopedAgentsApi();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (channelId: string) => api.unlinkChannel(agentId, channelId),
    onSuccess: refresh,
  });
}

export const agentPlaceKeys = {
  keys: (agentId: string) => ["agents", agentId, "api-keys"] as const,
  webhook: (agentId: string) => ["agents", agentId, "webhook"] as const,
  whatsapp: (agentId: string) => ["agents", agentId, "whatsapp"] as const,
  computer: (agentId: string) => ["agents", agentId, "computer"] as const,
};

export function useAgentComputer(agentId: string, enabled: boolean) {
  return useQuery({
    queryKey: agentPlaceKeys.computer(agentId),
    queryFn: () => agentsApi.computer(agentId),
    enabled,
  });
}

export function usePutAgentComputer(agentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AgentComputer) => agentsApi.putComputer(agentId, body),
    onSuccess: (answer) => {
      client.setQueryData(agentPlaceKeys.computer(agentId), answer);
    },
  });
}

export function useApiKeys(agentId: string, enabled: boolean) {
  const api = useScopedAgentsApi();
  return useQuery({
    queryKey: agentPlaceKeys.keys(agentId),
    queryFn: () => api.apiKeys(agentId),
    enabled,
    select: (keys) => keys.filter((key) => key.revokedAt === null),
  });
}

export function useCreateApiKey(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (name: string) => api.createApiKey(agentId, name),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: agentPlaceKeys.keys(agentId) });
      refresh();
    },
  });
}

export function useRevokeApiKey(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (keyId: string) => api.revokeApiKey(agentId, keyId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: agentPlaceKeys.keys(agentId) });
      refresh();
    },
  });
}

export function useWebhook(agentId: string, enabled: boolean) {
  const api = useScopedAgentsApi();
  return useQuery({
    queryKey: agentPlaceKeys.webhook(agentId),
    queryFn: () => api.webhook(agentId),
    enabled,
  });
}

export function usePutWebhook(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (body: WebhookInput) => api.putWebhook(agentId, body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: agentPlaceKeys.webhook(agentId) });
      refresh();
    },
  });
}

export function useRemoveWebhook(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: () => api.removeWebhook(agentId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: agentPlaceKeys.webhook(agentId) });
      refresh();
    },
  });
}

export function useTestWebhook(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: () => api.testWebhook(agentId),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: agentPlaceKeys.webhook(agentId) });
      refresh();
    },
  });
}

export function useWhatsapp(agentId: string, enabled: boolean) {
  const api = useScopedAgentsApi();
  return useQuery({
    queryKey: agentPlaceKeys.whatsapp(agentId),
    queryFn: () => api.whatsapp(agentId),
    enabled,
  });
}

export function usePutWhatsapp(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: (body: WhatsappInput) => api.putWhatsapp(agentId, body),
    onSuccess: (whatsapp) => {
      client.setQueryData(agentPlaceKeys.whatsapp(agentId), whatsapp);
      refresh();
    },
  });
}

export function useRemoveWhatsapp(agentId: string) {
  const api = useScopedAgentsApi();
  const client = useQueryClient();
  const refresh = useRefreshAgents();
  return useMutation({
    mutationFn: () => api.removeWhatsapp(agentId),
    onSuccess: () => {
      client.setQueryData(agentPlaceKeys.whatsapp(agentId), null);
      refresh();
    },
  });
}

export function useCompanySkills(enabled: boolean) {
  return useQuery({ queryKey: companyKeys.skills, queryFn: companyApi.skills, enabled });
}
