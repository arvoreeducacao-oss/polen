import { join } from "node:path";
import { modelTaskClassifier } from "../../chat/task-classifier.ts";
import { outboundFetch } from "../../net/outbound-fetch.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { ConnectedConnectorsSource } from "../../chat/turn-hints/service.ts";
import type { ReturnThroughCompany } from "../../relay/sign-in-return.ts";
import type { WatchTools } from "../agent/events/sources.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { freshGitHubToken } from "../code/github/account.ts";
import { connectorAccess, type ConnectorAccess } from "./connectors/app-access.ts";
import { companyOrNull, managedForRow } from "./connectors/company-rules.ts";
import { connectorReads, type ConnectorReads } from "./connectors/connector-reads.ts";
import { ConnectorIcons } from "./connectors/icons.ts";
import type { ConnectorFileSaved } from "./connectors/kept-files.ts";
import { ConnectorManager } from "./connectors/manager.ts";
import { ConnectPrompts } from "./connectors/connect-prompts.ts";
import { ManagedConnectorTools, companyCalledConnectors } from "./connectors/managed.ts";
import { PendingSignIns } from "./connectors/oauth.ts";
import { connectorRoutes, signInCallbackPath, signInCallbackRoutes } from "./connectors/routes.ts";
import { ConnectorStore, parseTools } from "./connectors/store.ts";
import { connectorContributor } from "./connectors/tools.ts";
import { McpAppCalls } from "./connectors/mcp-apps/calls.ts";
import { mcpAppCapture } from "./connectors/mcp-apps/capture.ts";
import { mcpAppPreviewPath, mcpAppPreviewRoutes, mcpAppRoutes } from "./connectors/mcp-apps/routes.ts";
import { McpAppStore } from "./connectors/mcp-apps/store.ts";
import { PreviewSigner } from "../work/artifacts/preview-token.ts";
import { dataRoutes } from "./data/routes.ts";
import { instructionsContributor, instructionsRoutes } from "./instructions/instructions.ts";
import { writingStyleContributor, writingStyleRoutes } from "./writing-style/writing-style.ts";
import { memoryRoutes } from "./memory/routes.ts";
import { MemoryStore } from "./memory/store.ts";
import { memoryContributor } from "./memory/tools.ts";
import { ProjectSettingsStore } from "./projects/store.ts";
import { CompanySkills } from "./skills/company.ts";
import { skillRoutes } from "./skills/routes.ts";
import { SkillStore } from "./skills/store.ts";
import { SkillImageFiles } from "./skills/images.ts";
import { skillContributor } from "./skills/tools.ts";
import { autoPolicy, withCompanySpend } from "./usage/auto-policy.ts";
import { usageRoutes } from "./usage/routes.ts";
import { UsageService } from "./usage/service.ts";
import { aiTitleWriter } from "./usage/titles.ts";
import { PastedSecrets } from "./vault/pasted.ts";
import { SecretPrompts } from "./vault/prompts.ts";
import { vaultRoutes } from "./vault/routes.ts";
import { vaultContributor } from "./vault/tools.ts";
import type { SecretVault } from "./vault/vault.ts";

export type PersonalizeOptions = {
  language?: () => Promise<string | null>;
  memoryOff?: (conversationId: string) => Promise<boolean>;
  isPersonalAgent?: (conversationId: string) => Promise<boolean>;
  connectorFileSaved?: ConnectorFileSaved;
  vault?: SecretVault;
  returnThroughCompany?: ReturnThroughCompany;
};

export type PersonalizeModule = AreaModule & {
  connectorAccess: ConnectorAccess;
  connectorReads: ConnectorReads;
  connectedConnectors: ConnectedConnectorsSource;
  reconnectGitHubConnectors: () => Promise<void>;
  watchTools: WatchTools;
  appTools: (conversationId: string) => Promise<ToolHandler[]>;
  memory: MemoryStore;
  keepsMemoryToItself: (conversationId: string) => Promise<boolean>;
};

export function registerPersonalize(context: AreaContext, options: PersonalizeOptions = {}): PersonalizeModule {
  const usage = new UsageService({ db: context.db, settings: context.settings, connections: context.connections });
  context.runner.addGuard((input) => usage.guard(input));
  context.chat.setTitleWriter(
    aiTitleWriter({
      usage,
      connections: context.connections,
      repository: context.repository,
      recorder: context.usage,
    }),
  );
  context.chat.useAutoHooks({
    policy: async () => {
      const [jobs, company] = await Promise.all([usage.jobs(), context.company.me()]);
      return autoPolicy({ jobs, company });
    },
    spend: async () => withCompanySpend(await usage.spendStates(), await context.company.me()),
    classify: modelTaskClassifier({
      connections: context.connections,
      recorder: context.usage,
      preferred: async () => (await usage.jobs()).titles,
    }),
  });

  const projectSettings = new ProjectSettingsStore(context.db);
  const projectScope = projectSettings.lookup(context.repository);
  const connectorStore = new ConnectorStore(context.db);
  const pendingSignIns = new PendingSignIns();
  const githubClientId = context.config.server?.githubClientId ?? null;
  const githubLinkOffered = context.workspace.kind === "workbench" && githubClientId !== null;
  const outbound = outboundFetch(context.config.mode, context.config.server?.internalHosts);
  const connectorIcons = new ConnectorIcons({
    folder: join(context.config.dataDir, "connector-icons"),
    ...(outbound ? { fetch: outbound } : {}),
  });
  const connectors = new ConnectorManager({
    store: connectorStore,
    keys: context.keys,
    mode: context.config.mode,
    pending: pendingSignIns,
    outbound,
    icons: connectorIcons,
    ...(options.vault ? { vault: options.vault } : {}),
    ...(options.language ? { language: options.language } : {}),
    ...(options.returnThroughCompany ? { returnThroughCompany: options.returnThroughCompany } : {}),
    ...(githubLinkOffered
      ? { github: { token: () => freshGitHubToken({ keys: context.keys, clientId: githubClientId }) } }
      : {}),
    companyClients: {
      clientFor: async (row) => {
        const managed = managedForRow(row, await companyOrNull(() => context.company.me()));
        return managed?.oauthClientId ? { managedId: managed.id, clientId: managed.oauthClientId } : null;
      },
      token: (managedId, form) => context.company.managedOAuthToken(managedId, form),
    },
  });
  const connectPrompts = new ConnectPrompts({
    approvals: context.approvals,
    store: connectorStore,
    manager: connectors,
    company: () => context.company.me(),
  });
  const connectorDeps = {
    store: connectorStore,
    manager: connectors,
    prompts: connectPrompts,
    projects: projectSettings,
    keys: context.keys,
    pending: pendingSignIns,
    mode: context.config.mode,
    fallbackOrigin: context.baseUrl,
    company: () => context.company.me(),
    icons: connectorIcons,
  };

  const access = connectorAccess({
    store: connectorStore,
    manager: connectors,
    approvals: context.approvals,
    company: () => context.company.me(),
  });
  const mcpApps = new McpAppStore(context.db);
  const mcpAppSigner = new PreviewSigner();
  const mcpAppCapturer = mcpAppCapture({ store: mcpApps });
  const managedTools = new ManagedConnectorTools({
    approvals: context.approvals,
    autonomous: async () => (await context.company.me())?.autonomous === true,
    gateway: {
      tools: (id) => context.company.managedTools(id),
      call: (id, tool, args, signal) => context.company.callManaged(id, tool, args, signal),
      read: (id, uri, signal) => context.company.readManaged(id, uri, signal),
    },
    captureApp: mcpAppCapturer,
    files: context.files,
    fileSaved: options.connectorFileSaved,
  });
  const mcpAppCalls = new McpAppCalls({
    access,
    store: connectorStore,
    manager: connectors,
    approvals: context.approvals,
    company: {
      listed: (id) => managedTools.listed(id),
      call: (id, tool, args, signal) => managedTools.call(id, tool, args, signal),
      read: (id, uri, signal) => context.company.readManaged(id, uri, signal),
      companyRule: (tool) => managedTools.companyRule(tool),
    },
  });

  const skills = new SkillStore({ db: context.db, dataDir: context.config.dataDir });
  const companySkills = new CompanySkills({
    company: () => context.company.me(),
    body: (id) => context.company.skill(id),
    file: (id, sha256) => context.company.skillFile(id, sha256),
    settings: context.settings,
    cacheDir: join(context.config.dataDir, "company-skills"),
  });
  const memory = new MemoryStore({ db: context.db, settings: context.settings });
  const vault = options.vault ?? null;
  const secretPrompts = vault ? new SecretPrompts({ approvals: context.approvals, vault }) : null;
  const pastedSecrets = vault ? new PastedSecrets({ vault }) : null;
  if (pastedSecrets) context.chat.addMessageFilter((conversationId, text) => pastedSecrets.hide(conversationId, text));

  const appContributor = connectorContributor({
    store: connectorStore,
    manager: connectors,
    approvals: context.approvals,
    projectScope,
    company: () => context.company.me(),
    prompts: connectPrompts,
    captureApp: mcpAppCapturer,
    managed: managedTools,
    files: context.files,
    fileSaved: options.connectorFileSaved,
  });
  return {
    routes: [
      { path: "/usage", app: usageRoutes(usage) },
      { path: "/connectors", app: connectorRoutes(connectorDeps) },
      { path: signInCallbackPath, app: signInCallbackRoutes(connectorDeps), public: true },
      { path: "/mcp-apps", app: mcpAppRoutes({ store: mcpApps, calls: mcpAppCalls, signer: mcpAppSigner }) },
      { path: mcpAppPreviewPath, app: mcpAppPreviewRoutes({ store: mcpApps, signer: mcpAppSigner }), public: true },
      {
        path: "/skills",
        app: skillRoutes({ store: skills, mode: context.config.mode, company: companySkills }),
      },
      { path: "/memory", app: memoryRoutes(memory, projectSettings) },
      { path: "/instructions", app: instructionsRoutes(context.settings) },
      { path: "/writing-style", app: writingStyleRoutes(context.settings) },
      ...(vault && secretPrompts
        ? [
            {
              path: "/vault",
              app: vaultRoutes({ vault, prompts: secretPrompts, ...(pastedSecrets ? { pasted: pastedSecrets } : {}) }),
            },
          ]
        : []),
      {
        path: "/data",
        app: dataRoutes({
          db: context.db,
          files: context.files,
          settings: context.settings,
          memory,
          skills,
          connectors: connectorStore,
          localCowork: context.config.mode === "local",
        }),
      },
    ],
    contributors: [
      instructionsContributor(context.settings),
      writingStyleContributor({
        settings: context.settings,
        approvals: context.approvals,
        isPersonalAgent: options.isPersonalAgent ?? (async () => false),
        off: options.memoryOff ?? (async () => false),
      }),
      appContributor,
      skillContributor(
        skills,
        companySkills,
        new SkillImageFiles({ files: context.files, settings: context.settings }),
      ),
      memoryContributor({
        store: memory,
        repository: context.repository,
        db: context.db,
        files: context.files,
        projectScope,
        memoryOff: options.memoryOff,
      }),
      ...(vault && secretPrompts ? [vaultContributor({ vault, prompts: secretPrompts })] : []),
    ],
    connectorAccess: access,
    connectorReads: connectorReads({
      store: connectorStore,
      access,
      managed: managedTools,
      company: () => context.company.me(),
      widgetToolReads: (id, tool) => context.company.widgetToolReads(id, tool),
      chosenIn: async (conversationId) => (await projectScope(conversationId))?.connectorIds ?? null,
    }),
    reconnectGitHubConnectors: () => connectors.reconnectGitHubLinked(),
    appTools: async (conversationId) =>
      (await appContributor(conversationId, { webSearch: false, research: false })).tools,
    watchTools: {
      connectors: async () =>
        (await connectorStore.list())
          .filter((row) => row.enabled && row.status === "ready")
          .map((row) => ({
            id: row.id,
            url: row.url,
            tools: parseTools(row).map((tool) => ({ name: tool.name, description: tool.description })),
          })),
      usable: async (connectorId, tool) => {
        const resolved = await access.resolve(connectorId, tool);
        return resolved !== null && resolved.reads && !resolved.blocked && !resolved.asks;
      },
      call: (connectorId, tool, input, signal) => access.call(connectorId, tool, input, signal),
    },
    memory,
    keepsMemoryToItself: async (conversationId) => (await projectScope(conversationId))?.memoryScope === "project",
    connectedConnectors: async () => {
      const [rows, company] = await Promise.all([connectorStore.list(), companyOrNull(() => context.company.me())]);
      return [
        ...rows
          .filter((row) => row.enabled && row.status === "ready")
          .map((row) => ({ name: row.name, catalogId: row.catalogId, url: row.url })),
        ...companyCalledConnectors(company).map((entry) => ({
          name: entry.name,
          catalogId: entry.catalogId,
          url: entry.url,
        })),
      ];
    },
    close: () => void connectors.closeAll(),
  };
}
