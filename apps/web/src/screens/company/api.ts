import {
  AskedCompanyConnector,
  CompanyAiTasksView,
  CompanyChatDetail,
  CompanyChatPage,
  CompanyConnection,
  CompanyConnector,
  CompanyConnectorRequests,
  CompanyConnectors,
  CompanyDevicePage,
  CompanyEventPage,
  CompanyGroup,
  CompanyKeyCheck,
  CompanyModelRule,
  CompanyModelRules,
  CompanyPeoplePage,
  CompanyPersonRef,
  CompanyPersonRow,
  CompanyPoliciesView,
  CompanySkill,
  CompanySlackApp,
  CompanySpendLimit,
  CompanySpendLimits,
  CompanyUsage,
  ManagedCompanyConnector,
  ManagedCompanyConnectors,
  CreatedSkillPublishKey,
  MyCompany,
  MyCompanyFonts,
  type CompanyFont,
  SkillPublishKey,
  MyEmailNotifications,
  type AddManagedCompanyConnectorBody,
  type CompanyAudience,
  type CompanyAuditCategory,
  type CompanyConnectorRequest,
  type CompanyConnectorWrites,
  type CompanyCustomConnectors,
  type CompanyDevice,
  type CompanyLimitSubject,
  type CompanyModelPrice,
  type CompanyPersonAccess,
  type CompanyPolicies,
  type CompanyProvider,
  type CompanyRole,
  type CompanySkillPackageSettings,
  type CompanyTaskModel,
  type TaskKind,
  type EmailNotificationsUpdate,
  type ManagedConnectorToolKind,
  type PutCompanySlackAppBody,
  type PutManagedConnectorToolReviewBody,
  type UpdateManagedCompanyConnectorBody,
} from "@polen/shared";
import { ApiError, request } from "../../lib/api.ts";
import { simulatedCompanyApi } from "./simulated.ts";

export const companyPath = "/api/company";

export type ModelRuleChange = { audience?: CompanyAudience; price?: CompanyModelPrice | null };

export type PeopleFilter = { query?: string; groupId?: string; role?: CompanyRole; cursor?: string };
export type ChatFilter = { query?: string; incognito?: boolean; cursor?: string };
export type EventFilter = { category?: CompanyAuditCategory; query?: string; cursor?: string };
export type DeviceFilter = { query?: string; kind?: CompanyDevice["kind"]; cursor?: string };
export type NewSkill = {
  name: string;
  description: string;
  body: string;
  mode: CompanySkill["mode"];
  audience: CompanyAudience;
};
export type NewConnection = {
  provider: CompanyProvider;
  key: string;
  audience: CompanyAudience;
  baseUrl?: string;
  label?: string;
};

export type CompanyApi = {
  me: () => Promise<MyCompany | null>;
  notifications: () => Promise<MyEmailNotifications>;
  saveNotifications: (change: EmailNotificationsUpdate) => Promise<MyEmailNotifications>;
  people: (filter: PeopleFilter) => Promise<CompanyPeoplePage>;
  setRole: (personId: string, role: CompanyRole) => Promise<CompanyPersonRow>;
  setManager: (personId: string, managerId: string | null) => Promise<CompanyPersonRow>;
  setAccess: (personId: string, access: CompanyPersonAccess) => Promise<CompanyPersonRow>;
  groups: () => Promise<CompanyGroup[]>;
  createGroup: (name: string) => Promise<CompanyGroup>;
  renameGroup: (groupId: string, name: string) => Promise<CompanyGroup>;
  removeGroup: (groupId: string) => Promise<void>;
  groupMembers: (groupId: string) => Promise<CompanyPersonRef[]>;
  changeMembers: (groupId: string, change: { add: string[]; remove: string[] }) => Promise<{ members: number }>;
  connections: () => Promise<{ connections: CompanyConnection[]; people: number }>;
  checkKey: (body: { provider: CompanyProvider; key: string; baseUrl?: string }) => Promise<CompanyKeyCheck>;
  createConnection: (body: NewConnection) => Promise<CompanyConnection>;
  updateConnection: (
    connectionId: string,
    body: { audience?: CompanyAudience; label?: string },
  ) => Promise<CompanyConnection>;
  replaceKey: (connectionId: string, key: string) => Promise<CompanyConnection>;
  removeConnection: (connectionId: string) => Promise<void>;
  refreshModels: (connectionId: string) => Promise<CompanyConnection>;
  modelRules: () => Promise<CompanyModelRules>;
  setModelRule: (key: string, change: ModelRuleChange) => Promise<CompanyModelRule>;
  limits: () => Promise<CompanySpendLimits>;
  aiTasks: () => Promise<CompanyAiTasksView>;
  setAiTask: (kind: TaskKind, model: CompanyTaskModel | null) => Promise<CompanyAiTasksView>;
  putLimit: (body: {
    subject: CompanyLimitSubject;
    perPersonMicros: number | null;
    totalMicros: number | null;
  }) => Promise<CompanySpendLimit>;
  removePersonLimit: (personId: string) => Promise<void>;
  usage: (month: string) => Promise<CompanyUsage>;
  usageCsvUrl: (month: string) => string;
  chats: (filter: ChatFilter) => Promise<CompanyChatPage>;
  chat: (entryId: string) => Promise<CompanyChatDetail>;
  chatsCsvUrl: (filter: ChatFilter) => string;
  events: (filter: EventFilter) => Promise<CompanyEventPage>;
  eventsCsvUrl: (filter: EventFilter) => string;
  policies: () => Promise<CompanyPoliciesView>;
  putPolicies: (version: string, policies: CompanyPolicies) => Promise<CompanyPoliciesView>;
  devices: (filter: DeviceFilter) => Promise<CompanyDevicePage>;
  removeDevice: (deviceId: string) => Promise<void>;
  connectors: () => Promise<CompanyConnectors>;
  updateConnector: (
    connectorId: string,
    body: { audience?: CompanyAudience; writes?: CompanyConnectorWrites },
  ) => Promise<CompanyConnector>;
  addConnector: (body: { name: string; url: string }) => Promise<CompanyConnector>;
  askConnector: (body: { name: string; url: string }) => Promise<AskedCompanyConnector>;
  connectorRequests: () => Promise<CompanyConnectorRequest[]>;
  approveConnectorRequest: (requestId: string) => Promise<CompanyConnector>;
  declineConnectorRequest: (requestId: string) => Promise<void>;
  removeConnector: (connectorId: string) => Promise<void>;
  managedConnectors: () => Promise<ManagedCompanyConnector[]>;
  addManagedConnector: (body: AddManagedCompanyConnectorBody) => Promise<ManagedCompanyConnector>;
  updateManagedConnector: (
    connectorId: string,
    body: UpdateManagedCompanyConnectorBody,
  ) => Promise<ManagedCompanyConnector>;
  removeManagedConnector: (connectorId: string) => Promise<void>;
  refreshManagedTools: (connectorId: string) => Promise<ManagedCompanyConnector>;
  setManagedToolRule: (
    connectorId: string,
    tool: string,
    writes: CompanyConnectorWrites,
  ) => Promise<ManagedCompanyConnector>;
  reviewManagedTool: (
    connectorId: string,
    tool: string,
    kind: ManagedConnectorToolKind,
  ) => Promise<ManagedCompanyConnector>;
  updateConnectorSettings: (body: {
    custom?: CompanyCustomConnectors;
    ownSkills?: boolean;
  }) => Promise<CompanyConnectors>;
  skills: () => Promise<CompanySkill[]>;
  publishSkill: (body: NewSkill) => Promise<CompanySkill>;
  updateSkill: (skillId: string, body: Partial<NewSkill>) => Promise<CompanySkill>;
  publishSkillPackage: (archive: Blob, settings: CompanySkillPackageSettings) => Promise<CompanySkill>;
  replaceSkillPackage: (skillId: string, archive: Blob) => Promise<CompanySkill>;
  removeSkill: (skillId: string) => Promise<void>;
  fonts: () => Promise<CompanyFont[]>;
  skillPublishKeys: () => Promise<SkillPublishKey[]>;
  createSkillPublishKey: (name: string) => Promise<CreatedSkillPublishKey>;
  revokeSkillPublishKey: (keyId: string) => Promise<SkillPublishKey>;
  slackApp: () => Promise<CompanySlackApp>;
  saveSlackApp: (body: PutCompanySlackAppBody) => Promise<CompanySlackApp>;
  removeSlackApp: () => Promise<void>;
};

const json = (body: unknown) => JSON.stringify(body);
const id = (value: string) => encodeURIComponent(value);

export function searchOf(params: Record<string, string | boolean | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === false) continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

const admin = (path: string) => `${companyPath}/admin${path}`;

function skillPackageForm(archive: Blob, settings?: CompanySkillPackageSettings): FormData {
  const form = new FormData();
  if (settings) form.set("settings", JSON.stringify(settings));
  form.set("package", archive, "skill.zip");
  return form;
}

const chatSearch = (filter: ChatFilter) =>
  searchOf({ query: filter.query, incognito: filter.incognito ? "true" : undefined, cursor: filter.cursor });

const eventSearch = (filter: EventFilter) =>
  searchOf({ category: filter.category, query: filter.query, cursor: filter.cursor });

export const httpCompanyApi: CompanyApi = {
  me: async () => {
    try {
      return MyCompany.parse(await request(`${companyPath}/me`));
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.code === "device_revoked")) return null;
      throw error;
    }
  },
  notifications: async () => MyEmailNotifications.parse(await request(`${companyPath}/me/notifications`)),
  saveNotifications: async (change) =>
    MyEmailNotifications.parse(await request(`${companyPath}/me/notifications`, { method: "PUT", body: json(change) })),
  people: async (filter) => CompanyPeoplePage.parse(await request(admin(`/people${searchOf(filter)}`))),
  setRole: async (personId, role) =>
    CompanyPersonRow.parse(await request(admin(`/people/${id(personId)}`), { method: "PATCH", body: json({ role }) })),
  setManager: async (personId, managerId) =>
    CompanyPersonRow.parse(
      await request(admin(`/people/${id(personId)}`), { method: "PATCH", body: json({ managerId }) }),
    ),
  setAccess: async (personId, access) =>
    CompanyPersonRow.parse(
      await request(admin(`/people/${id(personId)}/access`), { method: "PUT", body: json({ access }) }),
    ),
  groups: async () => CompanyGroup.array().parse((await request<{ groups: unknown }>(admin("/groups"))).groups),
  createGroup: async (name) =>
    CompanyGroup.parse(await request(admin("/groups"), { method: "POST", body: json({ name }) })),
  renameGroup: async (groupId, name) =>
    CompanyGroup.parse(await request(admin(`/groups/${id(groupId)}`), { method: "PATCH", body: json({ name }) })),
  removeGroup: async (groupId) => {
    await request(admin(`/groups/${id(groupId)}`), { method: "DELETE" });
  },
  groupMembers: async (groupId) =>
    CompanyPersonRef.array().parse(
      (await request<{ people: unknown }>(admin(`/groups/${id(groupId)}/members`))).people,
    ),
  changeMembers: async (groupId, change) => {
    const body = await request<{ members: unknown }>(admin(`/groups/${id(groupId)}/members`), {
      method: "POST",
      body: json(change),
    });
    return { members: typeof body.members === "number" && body.members >= 0 ? body.members : 0 };
  },
  connections: async () => {
    const body = await request<{ connections: unknown; people: unknown }>(admin("/connections"));
    const people = typeof body.people === "number" && body.people >= 0 ? body.people : 0;
    return { connections: CompanyConnection.array().parse(body.connections), people };
  },
  checkKey: async (body) =>
    CompanyKeyCheck.parse(await request(admin("/connections/check"), { method: "POST", body: json(body) })),
  createConnection: async (body) =>
    CompanyConnection.parse(await request(admin("/connections"), { method: "POST", body: json(body) })),
  updateConnection: async (connectionId, body) =>
    CompanyConnection.parse(
      await request(admin(`/connections/${id(connectionId)}`), { method: "PATCH", body: json(body) }),
    ),
  replaceKey: async (connectionId, key) =>
    CompanyConnection.parse(
      await request(admin(`/connections/${id(connectionId)}/key`), { method: "PUT", body: json({ key }) }),
    ),
  removeConnection: async (connectionId) => {
    await request(admin(`/connections/${id(connectionId)}`), { method: "DELETE" });
  },
  refreshModels: async (connectionId) =>
    CompanyConnection.parse(await request(admin(`/connections/${id(connectionId)}/models`), { method: "POST" })),
  modelRules: async () => CompanyModelRules.parse(await request(admin("/models"))),
  setModelRule: async (key, change) =>
    CompanyModelRule.parse(await request(admin(`/models/${id(key)}`), { method: "PUT", body: json(change) })),
  limits: async () => CompanySpendLimits.parse(await request(admin("/limits"))),
  aiTasks: async () => CompanyAiTasksView.parse(await request(admin("/ai-tasks"))),
  setAiTask: async (kind, model) =>
    CompanyAiTasksView.parse(await request(admin(`/ai-tasks/${id(kind)}`), { method: "PUT", body: json({ model }) })),
  putLimit: async (body) =>
    CompanySpendLimit.parse(await request(admin("/limits"), { method: "PUT", body: json(body) })),
  removePersonLimit: async (personId) => {
    await request(admin(`/limits/people/${id(personId)}`), { method: "DELETE" });
  },
  usage: async (month) => CompanyUsage.parse(await request(admin(`/usage${searchOf({ month })}`))),
  usageCsvUrl: (month) => admin(`/usage.csv${searchOf({ month })}`),
  chats: async (filter) => CompanyChatPage.parse(await request(admin(`/audit/chats${chatSearch(filter)}`))),
  chat: async (entryId) => CompanyChatDetail.parse(await request(admin(`/audit/chats/${id(entryId)}`))),
  chatsCsvUrl: (filter) => admin(`/audit/chats.csv${chatSearch(filter)}`),
  events: async (filter) => CompanyEventPage.parse(await request(admin(`/audit/events${eventSearch(filter)}`))),
  eventsCsvUrl: (filter) => admin(`/audit/events.csv${eventSearch(filter)}`),
  policies: async () => CompanyPoliciesView.parse(await request(admin("/policies"))),
  putPolicies: async (version, policies) =>
    CompanyPoliciesView.parse(await request(admin("/policies"), { method: "PUT", body: json({ version, policies }) })),
  devices: async (filter) => CompanyDevicePage.parse(await request(admin(`/devices${searchOf(filter)}`))),
  removeDevice: async (deviceId) => {
    await request(admin(`/devices/${id(deviceId)}`), { method: "DELETE" });
  },
  connectors: async () => CompanyConnectors.parse(await request(admin("/connectors"))),
  updateConnector: async (connectorId, body) =>
    CompanyConnector.parse(
      await request(admin(`/connectors/${id(connectorId)}`), { method: "PATCH", body: json(body) }),
    ),
  addConnector: async (body) =>
    CompanyConnector.parse(await request(admin("/connectors"), { method: "POST", body: json(body) })),
  removeConnector: async (connectorId) => {
    await request(admin(`/connectors/${id(connectorId)}`), { method: "DELETE" });
  },
  askConnector: async (body) =>
    AskedCompanyConnector.parse(
      await request(`${companyPath}/me/connector-requests`, { method: "POST", body: json(body) }),
    ),
  connectorRequests: async () => CompanyConnectorRequests.parse(await request(admin("/connector-requests"))).requests,
  approveConnectorRequest: async (requestId) =>
    CompanyConnector.parse(await request(admin(`/connector-requests/${id(requestId)}/approve`), { method: "POST" })),
  declineConnectorRequest: async (requestId) => {
    await request(admin(`/connector-requests/${id(requestId)}/decline`), { method: "POST" });
  },
  managedConnectors: async () => ManagedCompanyConnectors.parse(await request(admin("/managed-connectors"))).connectors,
  addManagedConnector: async (body) =>
    ManagedCompanyConnector.parse(await request(admin("/managed-connectors"), { method: "POST", body: json(body) })),
  updateManagedConnector: async (connectorId, body) =>
    ManagedCompanyConnector.parse(
      await request(admin(`/managed-connectors/${id(connectorId)}`), { method: "PATCH", body: json(body) }),
    ),
  removeManagedConnector: async (connectorId) => {
    await request(admin(`/managed-connectors/${id(connectorId)}`), { method: "DELETE" });
  },
  refreshManagedTools: async (connectorId) =>
    ManagedCompanyConnector.parse(
      await request(admin(`/managed-connectors/${id(connectorId)}/tools/refresh`), { method: "POST" }),
    ),
  setManagedToolRule: async (connectorId, tool, writes) =>
    ManagedCompanyConnector.parse(
      await request(admin(`/managed-connectors/${id(connectorId)}/tools/${id(tool)}`), {
        method: "PUT",
        body: json({ writes }),
      }),
    ),
  reviewManagedTool: async (connectorId, tool, kind) =>
    ManagedCompanyConnector.parse(
      await request(admin(`/managed-connectors/${id(connectorId)}/tools/${id(tool)}/review`), {
        method: "PUT",
        body: json({ kind } satisfies PutManagedConnectorToolReviewBody),
      }),
    ),
  updateConnectorSettings: async (body) =>
    CompanyConnectors.parse(await request(admin("/connectors/settings"), { method: "PUT", body: json(body) })),
  skills: async () => CompanySkill.array().parse((await request<{ skills: unknown }>(admin("/skills"))).skills),
  publishSkill: async (body) =>
    CompanySkill.parse(await request(admin("/skills"), { method: "POST", body: json(body) })),
  updateSkill: async (skillId, body) =>
    CompanySkill.parse(await request(admin(`/skills/${id(skillId)}`), { method: "PATCH", body: json(body) })),
  publishSkillPackage: async (archive, settings) =>
    CompanySkill.parse(
      await request(admin("/skill-packages"), { method: "POST", body: skillPackageForm(archive, settings) }),
    ),
  replaceSkillPackage: async (skillId, archive) =>
    CompanySkill.parse(
      await request(admin(`/skill-packages/${id(skillId)}`), { method: "PUT", body: skillPackageForm(archive) }),
    ),
  removeSkill: async (skillId) => {
    await request(admin(`/skills/${id(skillId)}`), { method: "DELETE" });
  },
  fonts: async () => MyCompanyFonts.parse(await request(`${companyPath}/me/fonts`)).fonts,
  skillPublishKeys: async () =>
    SkillPublishKey.array().parse((await request<{ keys: unknown }>(admin("/skill-publish-keys"))).keys),
  createSkillPublishKey: async (name) =>
    CreatedSkillPublishKey.parse(await request(admin("/skill-publish-keys"), { method: "POST", body: json({ name }) })),
  revokeSkillPublishKey: async (keyId) =>
    SkillPublishKey.parse(await request(admin(`/skill-publish-keys/${id(keyId)}`), { method: "DELETE" })),
  slackApp: async () => CompanySlackApp.parse(await request(admin("/slack"))),
  saveSlackApp: async (body) =>
    CompanySlackApp.parse(await request(admin("/slack"), { method: "PUT", body: json(body) })),
  removeSlackApp: async () => {
    await request(admin("/slack"), { method: "DELETE" });
  },
};

export const usesSimulatedCompany = import.meta.env.DEV && import.meta.env.VITE_POLEN_SIMULATED_COMPANY === "1";

export const companyApi: CompanyApi = usesSimulatedCompany ? simulatedCompanyApi : httpCompanyApi;

export const companyKeys = {
  all: ["company"] as const,
  me: ["company", "me"] as const,
  connectorRequests: ["company", "connector-requests"] as const,
  notifications: ["company", "notifications"] as const,
  people: (filter: PeopleFilter) => ["company", "people", filter] as const,
  groups: ["company", "groups"] as const,
  members: (groupId: string) => ["company", "members", groupId] as const,
  connections: ["company", "connections"] as const,
  models: ["company", "models"] as const,
  limits: ["company", "limits"] as const,
  aiTasks: ["company", "ai-tasks"] as const,
  usage: (month: string) => ["company", "usage", month] as const,
  chats: (filter: ChatFilter) => ["company", "chats", filter] as const,
  chat: (entryId: string) => ["company", "chat", entryId] as const,
  events: (filter: EventFilter) => ["company", "events", filter] as const,
  policies: ["company", "policies"] as const,
  devices: (filter: DeviceFilter) => ["company", "devices", filter] as const,
  connectors: ["company", "connectors"] as const,
  managedConnectors: ["company", "managed-connectors"] as const,
  skills: ["company", "skills"] as const,
  skillPublishKeys: ["company", "skill-publish-keys"] as const,
  slackApp: ["company", "slack-app"] as const,
};
