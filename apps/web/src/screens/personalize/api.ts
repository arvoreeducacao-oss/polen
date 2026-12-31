import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AiJob,
  AiJobs,
  CatalogConnector,
  CompanyCalledConnector,
  Connector,
  ConnectorResult,
  ConnectPromptAction,
  ConnectPromptResult,
  CreateConnectorBody,
  CreateSkillBody,
  HistoryImportResult,
  HistorySource,
  ImportSkillsResult,
  LocalSkill,
  Memory,
  MemoryPreferences,
  MemoryScope,
  ModelSelection,
  Skill,
  SkillDetail,
  SpendLimits,
  ToolRule,
  UpdateConnectorBody,
  UpdateSkillBody,
  UpdateSpendLimitsBody,
  UsageReport,
} from "@polen/shared";
import { MyCompanySkills } from "@polen/shared";
import { request } from "../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);

export const personalizeKeys = {
  usage: (month: string, timeZone: string) => ["usage", month, timeZone] as const,
  limits: ["usage-limits"] as const,
  jobs: ["ai-jobs"] as const,
  connectors: ["connectors"] as const,
  skills: ["skills"] as const,
  skill: (id: string) => ["skill", id] as const,
  localSkills: ["skills-local"] as const,
  companySkills: ["skills-company"] as const,
  memory: ["memory"] as const,
};

export const personalizeApi = {
  usageReport: (month: string, timeZone: string) =>
    request<{ report: UsageReport }>(`/api/usage/report?${new URLSearchParams({ month, tz: timeZone }).toString()}`),
  saveLimits: (body: UpdateSpendLimitsBody) =>
    request<{ limits: SpendLimits }>("/api/usage/limits", { method: "PUT", body: json(body) }),
  jobs: () => request<{ jobs: AiJobs }>("/api/usage/jobs"),
  saveJob: (job: AiJob, model: ModelSelection | null) =>
    request<{ jobs: AiJobs }>("/api/usage/jobs", { method: "PUT", body: json({ job, model }) }),
  connectors: () =>
    request<{
      connectors: Connector[];
      company?: CompanyCalledConnector[];
      catalog: CatalogConnector[];
      canRunCommands: boolean;
    }>("/api/connectors"),
  createConnector: (body: CreateConnectorBody) =>
    request<ConnectorResult>("/api/connectors", { method: "POST", body: json(body) }),
  connectConnector: (id: string) => request<ConnectorResult>(`/api/connectors/${id}/connect`, { method: "POST" }),
  connectPrompt: (approvalId: string, action: ConnectPromptAction) =>
    request<ConnectPromptResult>(`/api/connectors/prompts/${encodeURIComponent(approvalId)}`, {
      method: "POST",
      body: json({ action }),
    }),
  updateConnector: (id: string, body: UpdateConnectorBody) =>
    request<ConnectorResult>(`/api/connectors/${id}`, { method: "PATCH", body: json(body) }),
  setToolRule: (id: string, tool: string, rule: ToolRule) =>
    request<ConnectorResult>(`/api/connectors/${id}/tools/${encodeURIComponent(tool)}`, {
      method: "PUT",
      body: json({ rule }),
    }),
  removeConnector: (id: string) => request<{ ok: true }>(`/api/connectors/${id}`, { method: "DELETE" }),
  skills: () => request<{ skills: Skill[]; canReadFolders: boolean }>("/api/skills"),
  skill: (id: string) => request<{ skill: SkillDetail }>(`/api/skills/${id}`),
  localSkills: () => request<{ skills: LocalSkill[] }>("/api/skills/local"),
  companySkills: async () => MyCompanySkills.parse(await request("/api/skills/company")),
  setCompanySkill: (id: string, on: boolean) =>
    request<void>(`/api/skills/company/${encodeURIComponent(id)}`, { method: "PUT", body: json({ on }) }),
  createSkill: (body: CreateSkillBody) =>
    request<{ skill: SkillDetail }>("/api/skills", { method: "POST", body: json(body) }),
  updateSkill: (id: string, body: UpdateSkillBody) =>
    request<{ skill: SkillDetail }>(`/api/skills/${id}`, { method: "PATCH", body: json(body) }),
  removeSkill: (id: string) => request<{ ok: true }>(`/api/skills/${id}`, { method: "DELETE" }),
  importSkillZip: (file: File) => {
    const form = new FormData();
    form.set("file", file);
    return request<ImportSkillsResult>("/api/skills/import/zip", { method: "POST", body: form });
  },
  importSkillFolder: (path: string) =>
    request<ImportSkillsResult>("/api/skills/import/folder", { method: "POST", body: json({ path }) }),
  importSkillUrl: (url: string) =>
    request<ImportSkillsResult>("/api/skills/import/url", { method: "POST", body: json({ url }) }),
  memory: () => request<{ memories: Memory[]; preferences: MemoryPreferences }>("/api/memory"),
  saveMemoryPreferences: (patch: Partial<MemoryPreferences>) =>
    request<{ preferences: MemoryPreferences }>("/api/memory/preferences", { method: "PUT", body: json(patch) }),
  createMemory: (body: { text: string; scope: MemoryScope; projectId: string | null }) =>
    request<{ memory: Memory }>("/api/memory", { method: "POST", body: json(body) }),
  updateMemory: (id: string, body: { text?: string; scope?: MemoryScope; projectId?: string | null }) =>
    request<{ memory: Memory }>(`/api/memory/${id}`, { method: "PATCH", body: json(body) }),
  removeMemory: (id: string) => request<{ ok: true }>(`/api/memory/${id}`, { method: "DELETE" }),
  importHistory: (source: HistorySource, files: File[]) => {
    const form = new FormData();
    form.set("source", source);
    for (const file of files) form.append("files", file);
    return request<HistoryImportResult>("/api/data/import/history", { method: "POST", body: form });
  },
  importCoworkHere: () => request<HistoryImportResult>("/api/data/import/cowork", { method: "POST" }),
  importCoworkFrom: (deviceId: string) =>
    request<HistoryImportResult>(`/api/executor/desktops/${encodeURIComponent(deviceId)}/cowork`, { method: "POST" }),
};

export function exportUrl(locale: string): string {
  return `/api/data/export?${new URLSearchParams({ locale }).toString()}`;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function currentMonth(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(
    new Date(),
  );
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${value("year")}-${value("month")}`;
}

export function useUsageReport(month: string, timeZone: string) {
  return useQuery({
    queryKey: personalizeKeys.usage(month, timeZone),
    queryFn: async () => (await personalizeApi.usageReport(month, timeZone)).report,
  });
}

export function useSaveSpendLimits() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSpendLimitsBody) => personalizeApi.saveLimits(body),
    onSuccess: (result) => {
      client.setQueryData(personalizeKeys.limits, result.limits);
      void client.invalidateQueries({ queryKey: ["usage"] });
    },
  });
}

export function useAiJobs() {
  return useQuery({ queryKey: personalizeKeys.jobs, queryFn: async () => (await personalizeApi.jobs()).jobs });
}

export function useSaveAiJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { job: AiJob; model: ModelSelection | null }) => personalizeApi.saveJob(input.job, input.model),
    onSuccess: (result) => client.setQueryData(personalizeKeys.jobs, result.jobs),
  });
}

export function dollarsToMicros(text: string): number | null {
  const clean = text.replace(/[^0-9.,]/g, "").replace(",", ".");
  if (!clean) return null;
  const value = Number(clean);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 1_000_000);
}

export function microsToDollars(micros: number | null): string {
  if (micros === null) return "";
  const dollars = micros / 1_000_000;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

export function useConnectors() {
  return useQuery({ queryKey: personalizeKeys.connectors, queryFn: personalizeApi.connectors });
}

export function useConnectorAction<T>(action: (input: T) => Promise<ConnectorResult | { ok: true }>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: (result) => {
      if ("authUrl" in result && result.authUrl && /^https?:\/\//.test(result.authUrl)) {
        window.location.assign(result.authUrl);
        return;
      }
      void client.invalidateQueries({ queryKey: personalizeKeys.connectors });
    },
  });
}

export function useConnectFromCatalog() {
  return useConnectorAction((entry: CatalogConnector) =>
    personalizeApi.createConnector({ transport: "http", name: entry.name, url: entry.url ?? "", catalogId: entry.id }),
  );
}

export function useSkills() {
  return useQuery({ queryKey: personalizeKeys.skills, queryFn: personalizeApi.skills });
}

export function useCompanySkills() {
  return useQuery({ queryKey: personalizeKeys.companySkills, queryFn: personalizeApi.companySkills, retry: 1 });
}

export function useCompanySkillSwitch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => personalizeApi.setCompanySkill(id, on),
    onSuccess: (_, { id, on }) =>
      client.setQueryData<MyCompanySkills>(personalizeKeys.companySkills, (current) =>
        current
          ? { ...current, skills: current.skills.map((skill) => (skill.id === id ? { ...skill, on } : skill)) }
          : current,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: personalizeKeys.companySkills }),
  });
}

export function useSkill(id: string | null) {
  return useQuery({
    queryKey: personalizeKeys.skill(id ?? ""),
    queryFn: async () => (await personalizeApi.skill(id ?? "")).skill,
    enabled: Boolean(id),
  });
}

export function useSkillChange<T, R>(action: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: personalizeKeys.skills });
      void client.invalidateQueries({ queryKey: ["skill"] });
      void client.invalidateQueries({ queryKey: personalizeKeys.localSkills });
    },
  });
}

export function useMemory() {
  return useQuery({ queryKey: personalizeKeys.memory, queryFn: personalizeApi.memory });
}

export function useMemoryChange<T, R>(action: (input: T) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: () => void client.invalidateQueries({ queryKey: personalizeKeys.memory }),
  });
}
