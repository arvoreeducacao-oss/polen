import { agentConversation } from "./company/agent-conversation.ts";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  AiJobs,
  LastChatModel,
  executorAsks,
  executorOps,
  type ApprovalPlace,
  type CompanyPolicies,
  type Connection,
  type ModelOption,
} from "@polen/shared";
import { ApprovalService, approvalRoutes } from "./approvals/service.ts";
import { agentActionNeedsOk, postPlaceOf } from "./areas/agent/approval-guard.ts";
import { registerPersonalAgent, type PersonalAgentModule } from "./areas/agent/index.ts";
import type { AgentNotifier } from "./areas/agent/service.ts";
import { gatewayAgentRinger, type AgentRinger } from "./notify/agent-ringer.ts";
import { registerAnalysis } from "./areas/analysis/index.ts";
import { registerApps, type AppsModule } from "./areas/apps/index.ts";
import { registerCode, type ScratchOutputs } from "./areas/code/index.ts";
import { DriveClient, desktopDrivePrefix } from "./areas/drive/client.ts";
import { DocumentRoomClient, desktopRoomPrefix, roomApiPrefix } from "./areas/drive/document-rooms.ts";
import { DriveLinks } from "./areas/drive/links.ts";
import { DriveLiveDocuments } from "./areas/drive/live-documents.ts";
import { registerDrive } from "./areas/drive/index.ts";
import { drivePersonFinder } from "./areas/drive/people.ts";
import { registerGuide } from "./areas/guide/index.ts";
import { registerConversationNaming } from "./areas/naming/index.ts";
import { registerQuestions } from "./areas/questions/index.ts";
import type { AreaContext, AreaModule } from "./areas/context.ts";
import { secretOutputFilter } from "./areas/personalize/vault/detect.ts";
import { SecretVault } from "./areas/personalize/vault/vault.ts";
import { registerPersonalize } from "./areas/personalize/index.ts";
import { aiJobsKey } from "./areas/personalize/usage/service.ts";
import { registerSlack } from "./areas/slack/index.ts";
import { registerTasks, type TasksModule, type TasksOptions } from "./areas/tasks/index.ts";
import {
  registerRemoteUserBrowser,
  registerUserBrowser,
  type UserBrowserHost,
  type UserBrowserOptions,
} from "./areas/user-browser/index.ts";
import { registerWidgets } from "./areas/widgets/index.ts";
import { registerWork } from "./areas/work/index.ts";
import { GatewayAuth } from "./auth/gateway-auth.ts";
import { LocalAuth } from "./auth/local-auth.ts";
import { ChatService } from "./chat/chat-service.ts";
import { ChatRepository } from "./chat/repository.ts";
import { commandGrants } from "./areas/code/command-grants.ts";
import { chatRoutes } from "./chat/routes.ts";
import { StreamHub } from "./chat/stream-hub.ts";
import { TurnRunner } from "./chat/turn-runner.ts";
import { TurnHints } from "./chat/turn-hints/service.ts";
import { CompanyAuditOutbox } from "./company/audit-outbox.ts";
import { CompanyClient } from "./company/client.ts";
import { CompanyRetention } from "./company/retention.ts";
import { WorkloadIdentityFiles } from "./company/workload-identity.ts";
import { cloudOrgUpstream, companyForwardRoutes, desktopOrgUpstream, type OrgUpstream } from "./company/forward.ts";
import {
  ServerConfigError,
  takeDriveKey,
  takeIdentityKey,
  takeMasterKey,
  takeOrgKey,
  type EngineConfig,
} from "./config.ts";
import { connectionRoutes, modelRoutes, planRoutes } from "./connections/routes.ts";
import { agentChatModel } from "./chat/agent-model.ts";
import { lastChatModelKey, newChatModel } from "./chat/new-chat-model.ts";
import { PlanLoginService } from "./connections/plan-login.ts";
import { ConnectionService } from "./connections/service.ts";
import { openDatabase, type DatabaseHandle } from "./db/client.ts";
import { fileRoutes } from "./files/routes.ts";
import { FileService } from "./files/service.ts";
import { modelVideoWatcher } from "./files/video.ts";
import { staticHandler } from "./http/static.ts";
import { mountScreensViewer, personCapabilities } from "./areas/drive/screens-viewer-host.ts";
import { EncryptedFileKeyStore, type KeyStore } from "./keystore/key-store.ts";
import { outboundFetch } from "./net/outbound-fetch.ts";
import { PushNotifier } from "./notify/push-notifier.ts";
import { ScheduleReporter } from "./notify/schedule-reporter.ts";
import { RelayClient, browserLinkCallbackPath, relayLinkRoutes } from "./relay/client.ts";
import { companyAccountRoutes, serverCompanyAccountRoutes } from "./relay/company-account.ts";
import { returnThroughCompany } from "./relay/sign-in-return.ts";
import { sendBrowserLinkPage } from "./relay/link-page.ts";
import { windowRoutes } from "./relay/window.ts";
import { RelayHub, relayRoutes } from "./relay/hub.ts";
import { ExecutorClient, executorClientRoutes } from "./executor/client.ts";
import { ExecutorHub, executorRoutes } from "./executor/hub.ts";
import { ExecutorLog } from "./executor/log.ts";
import { McpRelay, macClaudeHandler, macCodexHandler, macPlansOf, sharedPlans } from "./executor/mac-plans.ts";
import { macLocalHandler, macLocalPlans } from "./executor/mac-local.ts";
import { macBrowserHandler, type SharedBrowser } from "./executor/mac-browser.ts";
import { desktopUserBrowserHandlers } from "./executor/desktop-user-browser.ts";
import { desktopConnections, relayToolCall } from "./executor/plans.ts";
import { coworkRoutes, macCoworkHandler } from "./executor/cowork.ts";
import { historyRoutes, macHistoryHandler } from "./executor/history.ts";
import { MacBench } from "./executor/bench.ts";
import { ExecutorFolders } from "./executor/folders.ts";
import { macHandlers, type ExecutorExtensionStep, type ExecutorPrompt } from "./executor/mac-handlers.ts";
import { withDeniedBackoff } from "./executor/ask-on-mac.ts";
import { Preferences, SettingsService, allowEverythingSource, settingsRoutes } from "./settings/service.ts";
import { ToolBridge } from "./tools/bridge.ts";
import { UsageRecorder } from "./usage/recorder.ts";
import { commandsAfter, workspaceFor, type WorkspaceHost } from "./workspace-host/index.ts";
import { brand } from "@polen/shared/brand";
import { DesktopReleaseCheck, desktopReleaseRoutes } from "./releases/desktop-release.ts";

type UpgradeListener = (request: IncomingMessage, socket: Duplex, head: Buffer) => void;

export type Engine = {
  app: Hono;
  auth: LocalAuth;
  gateway: GatewayAuth | null;
  config: EngineConfig;
  services: {
    connections: ConnectionService;
    chat: ChatService;
    repository: ChatRepository;
    runner: TurnRunner;
    hub: StreamHub;
    files: FileService;
    settings: SettingsService;
    usage: UsageRecorder;
    approvals: ApprovalService;
  };
  database: DatabaseHandle;
  executor: { hub: ExecutorHub | null; client: ExecutorClient | null };
  window: { companyOrigin: () => string | null; onChange: (listener: () => void) => () => void };
  tasks: Pick<TasksModule, "onNotification" | "tick" | "nextRunAt" | "busy">;
  agent: Pick<PersonalAgentModule, "service">;
  apps: Pick<AppsModule, "onEvent" | "list" | "get" | "setShortcutApplier" | "setHost">;
  busy: () => string[];
  setPort: (port: number) => void;
  attachUpgrade: (server: { on: (event: "upgrade", listener: UpgradeListener) => unknown }) => void;
  close: () => void;
};

export async function createEngine(
  config: EngineConfig,
  overrides: {
    keys?: KeyStore;
    database?: DatabaseHandle;
    cliEnv?: NodeJS.ProcessEnv;
    identityKey?: Buffer;
    driveKey?: Buffer;
    orgKey?: Buffer;
    tasks?: TasksOptions;
    workspace?: WorkspaceHost;
    company?: CompanyClient;
    executorPrompt?: ExecutorPrompt;
    executorExtensionStep?: ExecutorExtensionStep;
    userBrowser?: UserBrowserOptions;
    agentNotify?: AgentNotifier;
    agentRinger?: AgentRinger;
    agentTurnHoldMs?: number;
    resumed?: boolean;
  } = {},
): Promise<Engine> {
  const publicPaths: string[] = [];
  const gateway =
    config.mode === "server"
      ? gatewayAuthFor(
          config,
          overrides.identityKey ?? takeIdentityKey(),
          overrides.driveKey ?? takeDriveKey(),
          overrides.orgKey ?? takeOrgKey(),
          () => publicPaths,
        )
      : null;
  const database = overrides.database ?? (await openDatabase({ dataDir: config.dataDir }));
  const { db } = database;
  const keys =
    overrides.keys ?? new EncryptedFileKeyStore({ dataDir: config.dataDir, masterKeyBase64: takeMasterKey() });
  const vault = await SecretVault.open({ db, keys });
  const hideSecrets = secretOutputFilter(vault);
  let port = config.port;
  const baseUrl = () => `http://127.0.0.1:${port}`;

  const hub = new StreamHub();
  const usage = new UsageRecorder(db);
  const files = new FileService({ db, dataDir: config.dataDir });
  const orgSigner = gateway?.orgSigner() ?? null;
  const orgUpstream = (): OrgUpstream | null =>
    cloudOrgUpstream(config.server?.orgUrl ?? null, orgSigner) ??
    desktopOrgUpstream(relayClient?.desktopSigner() ?? null);
  const desktopRemoved = () => void relayClient?.markRemoved();
  const company = overrides.company ?? new CompanyClient({ upstream: orgUpstream, onRevoked: desktopRemoved });
  const companyPolicies = async (): Promise<CompanyPolicies | null> => (await company.me())?.policies ?? null;
  const executorHub = gateway ? new ExecutorHub() : null;
  const connections = new ConnectionService({
    db,
    keys,
    workRoot: join(config.dataDir, "work"),
    cliEnv: overrides.cliEnv,
    planShell: config.mode === "local",
    company,
    desktop: executorHub ? desktopConnections(executorHub) : null,
    outbound: outboundFetch(config.mode, config.server?.internalHosts),
  });
  files.useVideoWatcher(modelVideoWatcher({ connections, recorder: usage }));
  const cliEnv = () => overrides.cliEnv ?? process.env;
  const planLogins = new PlanLoginService({
    env: cliEnv,
    folder: join(config.dataDir, "work", "sign-in"),
    verify: (provider) => connections.checkPlan(provider),
    onSignedIn: (provider) => connections.refreshProvider(provider),
  });
  const repository = new ChatRepository(db);
  const bridge = new ToolBridge({ filterOutput: (text) => hideSecrets(text).text });
  const runner = new TurnRunner({ repository, connections, files, hub, usage, bridge, baseUrl });
  runner.addOutputFilter(hideSecrets);
  const turnHints = new TurnHints({ db, repository, hub });
  runner.onTurnEnd((turn) => turnHints.noteTurn(turn));
  const settings = new SettingsService(db);
  const agentOwner: { current: ((conversationId: string) => Promise<boolean>) | null } = { current: null };
  const agentPostsAlone: { current: ((place: ApprovalPlace) => Promise<boolean>) | null } = { current: null };
  const approvals = new ApprovalService({
    db,
    hub,
    policies: companyPolicies,
    standing: commandGrants({ settings, repository }),
    allowEverything: allowEverythingSource({ settings, company }),
    autonomous: async () => (await company.me())?.autonomous === true,
    agentRule: async (request) => {
      const email = (await company.me().catch(() => null))?.person.email;
      if (!agentActionNeedsOk(request, email ? [email] : [])) return null;
      if ((await agentOwner.current?.(request.conversationId)) !== true) return null;
      const place = postPlaceOf(request);
      if (place && (await agentPostsAlone.current?.(place)) === true) return { rule: "allow" };
      return { rule: "ask", place };
    },
  });
  const auditOutbox = new CompanyAuditOutbox({ db, settings, client: company });
  auditOutbox.start();
  const retention = new CompanyRetention({ db, policies: companyPolicies });
  retention.start();
  const identityDirectory = config.server?.orgUrl ? config.server.identityDirectory : undefined;
  const workloadIdentity = identityDirectory
    ? new WorkloadIdentityFiles({ client: company, directory: identityDirectory })
    : null;
  workloadIdentity?.start();
  const workspace = overrides.workspace ?? workspaceFor(config);
  const gatewayUrl = config.server?.gatewayUrl;
  const isIncognito = async (conversationId: string) =>
    (await repository.getConversation(conversationId))?.incognito === true;
  const notifier =
    gateway && gatewayUrl
      ? new PushNotifier({
          gatewayUrl,
          sign: (method, target) => gateway.signForGateway(method, target),
          locale: async () => {
            const chosen = (await settings.read("preferences", Preferences)).locale;
            return chosen === "auto" ? (gateway.lastLocale() ?? "en") : chosen;
          },
          incognito: isIncognito,
        })
      : null;
  const stopNotifying = notifier ? notifier.attach(approvals) : () => undefined;
  const relayHub = gateway
    ? new RelayHub({
        onNewApproval: (approval, desktopName) =>
          void notifier?.notifyRelayed(approval, desktopName).catch(() => undefined),
      })
    : null;
  const relayClient = gateway ? null : new RelayClient({ approvals, settings, keys, incognito: isIncognito });
  await relayClient?.start();
  const executorLog = relayClient ? new ExecutorLog(db) : null;
  const executorFolders = relayClient
    ? new ExecutorFolders(db, { worktrees: join(config.dataDir, "executor", "worktrees") })
    : null;
  const macBench = relayClient ? new MacBench({ folder: join(config.dataDir, "executor"), env: cliEnv }) : null;
  const mcpRelay = relayClient
    ? new McpRelay({
        ask: (op, input, options) =>
          executorClient?.ask(op, input, options) ?? Promise.resolve({ ok: false, refusal: "gone" }),
        baseUrl,
      })
    : null;
  const sharedBrowser: { current: SharedBrowser | null } = { current: null };
  const sharedUserBrowser: { current: UserBrowserHost | null } = { current: null };
  const executorPrompt = overrides.executorPrompt ? withDeniedBackoff(overrides.executorPrompt) : null;
  const executorClient: ExecutorClient | null =
    relayClient && executorLog && executorFolders && macBench
      ? new ExecutorClient({
          link: relayClient,
          settings,
          log: executorLog,
          folders: executorFolders,
          plans: sharedPlans(async () => {
            const list = await connections.list();
            return [...macPlansOf(list), ...macLocalPlans(list, await connections.models())];
          }),
          handlers: new Map([
            ...macHandlers({
              folders: executorFolders,
              bench: macBench,
              prompt: executorPrompt,
              env: cliEnv,
            }),
            [executorOps.history, macHistoryHandler({ db, prompt: executorPrompt })],
            [executorOps.cowork, macCoworkHandler({ prompt: executorPrompt })],
            [executorOps.local, macLocalHandler({ servers: () => connections.list() })],
            [executorOps.browser, macBrowserHandler({ browser: () => sharedBrowser.current, prompt: executorPrompt })],
            ...desktopUserBrowserHandlers({
              host: () => sharedUserBrowser.current,
              prompt: executorPrompt,
              extensionStep: overrides.executorExtensionStep ?? null,
            }),
            ...(mcpRelay
              ? [
                  [
                    executorOps.claude,
                    macClaudeHandler({ folder: join(config.dataDir, "executor", "cli"), env: cliEnv, relay: mcpRelay }),
                  ] as const,
                  [
                    executorOps.codex,
                    macCodexHandler({ folder: join(config.dataDir, "executor", "cli"), env: cliEnv, relay: mcpRelay }),
                  ] as const,
                ]
              : []),
          ]),
        })
      : null;
  await executorClient?.start();
  const chat = new ChatService({
    repository,
    connections,
    files,
    hub,
    runner,
    autoSwitch: async () => (await settings.read("preferences", Preferences)).autoSwitch,
    rememberModel: (model) => settings.write(lastChatModelKey, { model }),
  });
  await repository.markInterrupted();
  if (!overrides.resumed) await repository.purgeIncognito();
  await approvals.expireLeftovers();

  const context: AreaContext = {
    config,
    db,
    keys,
    connections,
    chat,
    repository,
    runner,
    hub,
    files,
    settings,
    usage,
    approvals,
    company,
    workspace: workloadIdentity ? commandsAfter(() => workloadIdentity.ready(), workspace) : workspace,
    executor: executorHub,
    shareBrowser: (browser) => {
      sharedBrowser.current = browser;
    },
    baseUrl,
    cliEnv,
  };
  const newChatFor = async (models: ModelOption[], list: Connection[]) =>
    newChatModel({
      remembered: (await settings.read(lastChatModelKey, LastChatModel)).model,
      chatJob: (await settings.read(aiJobsKey, AiJobs)).chat,
      connections: list,
      models,
    });
  const tasks = await registerTasks(context, overrides.tasks);
  const scratchOutputs: { current: ScratchOutputs | null } = { current: null };
  const slack = registerSlack(context, {
    scratchOutputs: () => scratchOutputs.current,
    chatModel: async () => {
      await connections.clearExpiredLimits();
      const models = await connections.models();
      const company = await context.company.me().catch(() => null);
      return agentChatModel(company, models) ?? (await newChatFor(models, await connections.list())).selection;
    },
  });
  const driveForPeople: { current: DriveClient | null } = { current: null };
  const roomClient = documentRoomClientFor(config, gateway, relayClient);
  const liveDocuments = roomClient
    ? new DriveLiveDocuments({
        rooms: roomClient,
        links: new DriveLinks(context.db),
        stopTurn: (conversationId) => runner.stop(conversationId),
      })
    : null;
  const work = registerWork(context, {
    findPerson: drivePersonFinder(() => driveForPeople.current),
    ...(liveDocuments ? { liveDocuments } : {}),
  });
  const githubLinked: { current: (() => Promise<void>) | null } = { current: null };
  const agentMemoryPass: { current: ((conversationId: string) => Promise<boolean>) | null } = { current: null };
  const code = registerCode(context, {
    onGitHubLinked: () => githubLinked.current?.() ?? Promise.resolve(),
    drivePicture: async (itemId, sha256) => {
      const picture = await driveForPeople.current?.download(itemId, sha256);
      return picture?.ok ? picture.data : null;
    },
    vault: { environment: (command) => vault.environment(command), hide: hideSecrets },
    isAgentConversation: agentConversation({
      personalAgentOwns: (conversationId) => agentOwner.current?.(conversationId) ?? Promise.resolve(false),
      company: () => context.company.me(),
    }),
  });
  scratchOutputs.current = code.scratchOutputs;
  const personalize = registerPersonalize(context, {
    memoryOff: async (conversationId) =>
      (await slack.channelConversation(conversationId)) || ((await agentMemoryPass.current?.(conversationId)) ?? false),
    isPersonalAgent: async (conversationId) => (await agentOwner.current?.(conversationId)) ?? false,
    connectorFileSaved: code.copyToScratch,
    vault,
    language: async () => (await tasks.person()).locale,
    returnThroughCompany: returnThroughCompany(() => relayClient?.desktopSigner() ?? null),
  });
  githubLinked.current = personalize.reconnectGitHubConnectors;
  turnHints.useConnectors(personalize.connectedConnectors);
  const apps = registerApps(context, { connectors: personalize.connectorAccess });
  const userBrowser = config.mode === "local" ? registerUserBrowser(context, overrides.userBrowser) : null;
  sharedUserBrowser.current = userBrowser?.host ?? null;
  const driveClient = driveClientFor(config, gateway, relayClient);
  driveForPeople.current = driveClient;
  const personalAgent = registerPersonalAgent(context, {
    tasks,
    browser: async () => (await sharedBrowser.current?.live?.()) ?? null,
    notify: overrides.agentNotify ?? (notifier ? (event) => notifier.notifyAgent(event) : null),
    ringer:
      overrides.agentRinger ??
      (gateway && gatewayUrl
        ? gatewayAgentRinger({ gatewayUrl, sign: (method, target) => gateway.signForGateway(method, target) })
        : null),
    ...(overrides.agentTurnHoldMs !== undefined ? { turnHoldMs: overrides.agentTurnHoldMs } : {}),
    memory: personalize.memory,
    appTools: personalize.appTools,
    connectedApps: personalize.connectedConnectors,
    hiddenFromMemory: async (conversation) =>
      (await slack.channelConversation(conversation.id)) || (await personalize.keepsMemoryToItself(conversation.id)),
    ...(overrides.tasks?.now ? { now: overrides.tasks.now } : {}),
    ...(overrides.tasks?.start === false ? {} : { watchTools: personalize.watchTools }),
  });
  agentOwner.current = (conversationId) => personalAgent.service.owns(conversationId);
  agentPostsAlone.current = (place) => personalAgent.service.postsAloneIn(place);
  agentMemoryPass.current = (conversationId) => personalAgent.isMemoryPass(conversationId);
  const areas: AreaModule[] = [
    work,
    code,
    personalize,
    tasks,
    registerAnalysis(context),
    registerDrive(context, driveClient, roomClient),
    ...(liveDocuments ? [{ routes: [], contributors: [], close: () => liveDocuments.close() }] : []),
    registerGuide(context, { locale: async () => (await tasks.person()).locale }),
    registerConversationNaming(context),
    registerQuestions(context),
    registerWidgets(context, { reads: personalize.connectorReads, person: () => tasks.person() }),
    slack,
    apps,
    personalAgent,
    ...(userBrowser ? [userBrowser] : []),
    ...(executorHub ? [registerRemoteUserBrowser(context, executorHub)] : []),
  ];
  for (const area of areas) for (const route of area.routes) if (route.public) publicPaths.push(route.path);
  for (const area of areas) for (const contributor of area.contributors) chat.addContributor(contributor);
  for (const area of areas) for (const guard of area.turnGuards ?? []) chat.addTurnGuard(guard);
  for (const area of areas) for (const holder of area.turnHolders ?? []) chat.addTurnHolder(holder);
  for (const area of areas) for (const keeper of area.queueKeepers ?? []) chat.addQueueKeeper(keeper);
  const stopTaskNotifying = notifier ? notifier.attachTasks(tasks.onNotification) : () => undefined;
  if (overrides.tasks?.start ?? true) tasks.start();
  const scheduleReporter =
    gateway && gatewayUrl
      ? new ScheduleReporter({
          gatewayUrl,
          sign: (method, target) => gateway.signForGateway(method, target),
          state: async () => ({
            nextRunAt: earliestRun(await tasks.nextRunAt(), personalAgent.watcher.nextWakeAt()),
            busy: tasks.busy() || runner.hasActiveTurns() || personalAgent.watcher.watching(),
          }),
        })
      : null;
  scheduleReporter?.start();

  const hosts = () => [
    `127.0.0.1:${port}`,
    `localhost:${port}`,
    ...config.devOrigins.map((origin) => new URL(origin).host),
  ];
  const origins = () => [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...config.devOrigins];
  const auth = new LocalAuth(db, hosts, origins, () => port);

  const app = new Hono();
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error("engine error", error instanceof Error ? error.name : "unknown");
    return c.json({ error: "internal" }, 500);
  });
  app.use("*", gateway ? gateway.guard() : auth.guardHost());

  app.route("/mcp/turn", bridge.routes());
  for (const area of areas) for (const route of area.routes) if (route.public) app.route(route.path, route.app);
  if (mcpRelay) app.route("/executor-mcp", mcpRelay.routes());
  if (executorHub) {
    const toolBridges = new Hono();
    toolBridges.route("/mcp/turn", bridge.routes());
    for (const area of areas)
      for (const route of area.routes) if (route.path === "/code-mcp") toolBridges.route(route.path, route.app);
    executorHub.answerWith(executorAsks.mcp, (_deviceId, input) => relayToolCall(toolBridges, input));
    executorHub.onWaiting((conversationId, mac) => hub.publish(conversationId, { type: "mac_waiting", mac }));
  }

  if (!gateway) {
    app.get("/auth/sign-in", async (c) => {
      const token = await auth.redeemSignInCode(c.req.query("code") ?? "");
      if (!token)
        return c.text(
          `This sign-in link expired or was already used. Start ${brand.name} again to get a new one.`,
          401,
        );
      auth.setSessionCookie(c, token);
      return c.redirect("/");
    });
  }

  if (relayClient) {
    const windowApp = new Hono();
    windowApp.use("*", auth.requireSession());
    windowApp.route("/", windowRoutes(relayClient));
    app.route("/window", windowApp);
    app.get(browserLinkCallbackPath, async (c) => {
      const outcome = await relayClient.finishBrowserLink({ code: c.req.query("code"), state: c.req.query("state") });
      return sendBrowserLinkPage(c, outcome);
    });
  }

  const api = new Hono();
  api.use("*", gateway ? gateway.requireSession() : auth.requireSession());
  api.get("/health", (c) => c.json({ ok: true }));
  api.get("/me", async (c) =>
    c.json({
      mode: config.mode,
      connections: (await connections.list()).length,
      person: gateway?.person(c) ?? null,
      companyOrigin: relayClient?.companyOrigin() ?? null,
    }),
  );
  api.route("/connections", connectionRoutes(connections));
  api.route("/plans", planRoutes(connections, planLogins));
  api.route("/models", modelRoutes(connections, newChatFor));
  api.route(
    "/conversations",
    chatRoutes({
      repository,
      service: chat,
      hub,
      runner,
      companyPolicies,
      hiddenConversations: personalAgent.conversationIds,
      ...(executorHub ? { waitingMac: (id: string) => executorHub.waitingIn(id) } : {}),
    }),
  );
  api.route("/files", fileRoutes(files));
  api.route("/settings", settingsRoutes(settings, company));
  api.route("/approvals", approvalRoutes(approvals));
  api.route("/desktop-release", desktopReleaseRoutes(new DesktopReleaseCheck({ drive: driveClient })));
  if (relayHub) api.route("/relay", relayRoutes(relayHub));
  if (relayClient) api.route("/relay", relayLinkRoutes(relayClient, baseUrl));
  if (executorHub) {
    api.route("/executor", executorRoutes(executorHub));
    api.route("/executor", historyRoutes({ hub: executorHub, db, dataDir: config.dataDir }));
    api.route("/executor", coworkRoutes({ hub: executorHub, db }));
  }
  if (executorClient && executorLog && executorFolders) {
    api.route("/executor", executorClientRoutes(executorClient, executorLog, executorFolders));
  }
  if (relayClient) {
    api.route(
      "/company/account",
      companyAccountRoutes(relayClient, { baseUrl, defaultServer: config.companyUrl ?? null }),
    );
  } else if (config.server) {
    api.route("/company/account", serverCompanyAccountRoutes(config.server.publicOrigin));
  }
  api.route(
    "/company",
    companyForwardRoutes({ upstream: orgUpstream, onRevoked: desktopRemoved, onChanged: () => company.forget() }),
  );
  for (const area of areas) for (const route of area.routes) if (!route.public) api.route(route.path, route.app);
  app.route("/api", api);

  mountScreensViewer(
    app,
    personCapabilities(() => driveClient),
  );
  if (config.webDir) app.get("*", staticHandler(config.webDir));

  return {
    app,
    auth,
    gateway,
    config,
    services: { connections, chat, repository, runner, hub, files, settings, usage, approvals },
    database,
    executor: { hub: executorHub, client: executorClient },
    window: {
      companyOrigin: () => relayClient?.companyOrigin() ?? null,
      onChange: (listener) => relayClient?.onLinkChange(listener) ?? (() => undefined),
    },
    tasks: { onNotification: tasks.onNotification, tick: tasks.tick, nextRunAt: tasks.nextRunAt, busy: tasks.busy },
    agent: { service: personalAgent.service },
    apps: {
      onEvent: apps.onEvent,
      list: apps.list,
      get: apps.get,
      setShortcutApplier: apps.setShortcutApplier,
      setHost: apps.setHost,
    },
    busy: () =>
      [
        runner.hasUnsavedTurns() || chat.hasPendingTurns() ? "answer" : null,
        approvals.hasPending() ? "approval" : null,
        tasks.busy() ? "task" : null,
        planLogins.signingIn() ? "sign_in" : null,
        ...areas.map((area) => area.busyWith?.() ?? null),
      ].filter((reason): reason is string => reason !== null),
    setPort: (value) => {
      port = value;
    },
    attachUpgrade: (server) => {
      server.on("upgrade", (request, socket, head) => {
        if (gateway && !gateway.acceptUpgrade(request, socket)) return;
        if (relayHub?.handleUpgrade(request, socket, head)) return;
        if (executorHub?.handleUpgrade(request, socket, head)) return;
        for (const area of areas) if (area.upgrade?.(request, socket, head)) return;
        socket.destroy();
      });
    },
    close: () => {
      stopNotifying();
      stopTaskNotifying();
      scheduleReporter?.stop();
      relayHub?.close();
      executorHub?.close();
      executorClient?.close();
      macBench?.close();
      relayClient?.close();
      auditOutbox.close();
      retention.close();
      workloadIdentity?.stop();
      planLogins.close();
      for (const area of areas) area.close?.();
      database.close();
    },
  };
}

function earliestRun(...times: (string | null)[]): string | null {
  const known = times.filter((time): time is string => time !== null).sort((a, b) => Date.parse(a) - Date.parse(b));
  return known[0] ?? null;
}

function driveClientFor(
  config: EngineConfig,
  gateway: GatewayAuth | null,
  relay: RelayClient | null,
): DriveClient | null {
  const sign = gateway?.driveSigner() ?? null;
  const baseUrl = config.server?.driveUrl;
  if (sign && baseUrl) return new DriveClient({ baseUrl, sign });
  if (!relay) return null;
  return new DriveClient({
    endpoint: () => {
      const desktop = relay.desktopSigner();
      return desktop ? { origin: desktop.origin, fetchPrefix: desktopDrivePrefix, sign: desktop.sign } : null;
    },
  });
}

function documentRoomClientFor(
  config: EngineConfig,
  gateway: GatewayAuth | null,
  relay: RelayClient | null,
): DocumentRoomClient | null {
  const sign = gateway?.driveSigner() ?? null;
  const roomsUrl = config.server?.roomsUrl;
  if (sign && roomsUrl) {
    const fixed = { origin: roomsUrl, fetchPrefix: roomApiPrefix, sign };
    return new DocumentRoomClient(() => fixed);
  }
  if (!relay) return null;
  return new DocumentRoomClient(() => {
    const desktop = relay.desktopSigner();
    return desktop ? { origin: desktop.origin, fetchPrefix: desktopRoomPrefix, sign: desktop.sign } : null;
  });
}

function gatewayAuthFor(
  config: EngineConfig,
  key: Buffer | null,
  driveKey: Buffer | null,
  orgKey: Buffer | null,
  publicPaths: () => string[],
): GatewayAuth {
  if (!config.server) throw new ServerConfigError(["POLEN_COMPUTER", "POLEN_OWNER", "POLEN_PUBLIC_ORIGIN"]);
  if (!key) throw new ServerConfigError(["POLEN_IDENTITY_KEY"]);
  return new GatewayAuth({ key, driveKey, orgKey, server: config.server, publicPaths });
}
