import { companyAllowsBrowser, enginesForConnection, type AttachmentPart, type CodeEngine } from "@polen/shared";
import { orgConnectionIdOf } from "../../company/adapter.ts";
import { findExecutable } from "../../providers/cli/process.ts";
import { ToolBridge } from "../../tools/bridge.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { ArtifactRepository } from "../work/artifacts/repository.ts";
import { AgentConsole } from "./agent-console.ts";
import { agentTools } from "./agent-tools.ts";
import { FolderService } from "./folders.ts";
import { gitReadTools, gitTools } from "./git-tools.ts";
import { WorkspaceClaudeAdapter } from "./engines/claude-code.ts";
import { WorkspaceCodexAdapter } from "./engines/codex.ts";
import type { EngineDeps } from "./engines/types.ts";
import { CodeGate } from "./gate.ts";
import { commandGrants, commandGrantsRoutes } from "./command-grants.ts";
import { unavailableWorkspace, type WorkspaceHost } from "../../workspace-host/index.ts";
import { codePlace, desktopPlaces } from "./place.ts";
import { codeInstructions } from "./instructions.ts";
import { GitPublisher } from "./publish.ts";
import { GitReader } from "./read.ts";
import { GitHubAccount } from "./github/account.ts";
import { GitHubApi } from "./github/api.ts";
import { startGitProxy } from "./github/proxy.ts";
import { PushTickets, ReadTickets } from "./github/tickets.ts";
import { codeRoutes } from "./routes.ts";
import type { CodeSessionRow } from "./schema.ts";
import { browserRuntime } from "./browser/runtime.ts";
import { browserInstructions } from "./browser/tools.ts";
import { isRemoteBrowsing, macBrowserTool } from "../../executor/mac-browser.ts";
import type { ExecutorHub } from "../../executor/hub.ts";
import { ScratchFolders } from "./scratch.ts";
import {
  deferredCodeTools,
  findRuntimes,
  scratchInstructions,
  startCodeWorkTool,
  type Runtime,
} from "./scratch-tools.ts";
import { CodeSessionService } from "./sessions.ts";
import { CodeStore } from "./store.ts";
import { terminalTools } from "./terminal-tools.ts";
import { TerminalManager } from "./terminals.ts";
import { lookAtVideoInstructions, lookAtVideoTool } from "./video-look-tool.ts";
import { VideoRecorder } from "./video-recorder.ts";
import { VideoRenders } from "./video-renders.ts";
import { videoRoutes } from "./video-routes.ts";
import { VideoStudio } from "./video-studio.ts";
import { videoTools } from "./video-tools.ts";
import { agentEnv } from "./workspace.ts";

export type ScratchOutputFile = { name: string; mime: string; bytes: Uint8Array };

export type ScratchOutputs = (
  conversationId: string,
  since: number,
  limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number },
) => Promise<ScratchOutputFile[]>;

export type CodeModule = AreaModule & {
  copyToScratch: (conversationId: string, part: AttachmentPart) => Promise<string | null>;
  scratchOutputs: ScratchOutputs;
};

export type CodeVault = {
  environment: (command?: string) => Record<string, string>;
  hide: (text: string) => { text: string };
};

export type CodeOptions = {
  isAgentConversation?: (conversationId: string) => Promise<boolean>;
  vault?: CodeVault;
  onGitHubLinked?: () => Promise<void>;
  drivePicture?: (itemId: string, sha256: string) => Promise<Uint8Array | null>;
};

export function registerCode(context: AreaContext, options: CodeOptions = {}): CodeModule {
  const store = new CodeStore(context.db);
  const agentConsole = new AgentConsole();
  const grants = commandGrants(context);
  const gate = new CodeGate(
    context.approvals,
    grants,
    async (conversationId) =>
      (await context.company.me())?.autonomous === true && Boolean((await store.get(conversationId))?.scratch),
  );
  const place = codePlace(context);
  const inCloud = place?.runsOn === "cloud";
  const workspace = place?.host ?? context.workspace;
  const desktop = context.executor ? desktopPlaces(context.executor) : null;
  const hostOf = (row: Pick<CodeSessionRow, "deviceId" | "folderPath" | "conversationId">): WorkspaceHost =>
    row.deviceId ? (sessions.placeFor(row)?.host ?? unavailableWorkspace) : workspace;
  const supportedEngines = new Set<CodeEngine>(["claude_code", "codex", "moss_agent"]);
  const bridge = new ToolBridge({ filterOutput: (text) => options.vault?.hide(text).text ?? text });
  const codeEnv = () => agentEnv(context.cliEnv());
  const commandEnv = (command?: string): NodeJS.ProcessEnv => ({
    ...codeEnv(),
    ...(options.vault?.environment(command) ?? {}),
  });
  const terminals = new TerminalManager({
    console: agentConsole,
    workPath: async (sessionId) => (await store.get(sessionId))?.workPath ?? null,
    env: () => commandEnv(),
    host: workspace.processes,
    within: (root) => workspace.within(root).processes,
    processes: async (sessionId, cwd) => {
      const row = await store.get(sessionId);
      return (row ? hostOf(row) : workspace).within(cwd).processes;
    },
    ...(inCloud ? { shell: "/bin/bash" } : {}),
    allowedOrigins: () => {
      const base = context.baseUrl();
      const publicOrigin = context.config.server?.publicOrigin;
      return [
        base,
        base.replace("127.0.0.1", "localhost"),
        ...context.config.devOrigins,
        ...(publicOrigin ? [publicOrigin] : []),
      ];
    },
  });
  const sessions: CodeSessionService = new CodeSessionService({
    context,
    place,
    desktop,
    store,
    console: agentConsole,
    supportedEngines: () => supportedEngines,
    onRemoved: (id) => terminals.forget(id),
    pullRequestChecks: (row) => publisher.checks(row),
    companyCode: async () => (await context.company.me())?.policies.code ?? null,
    removeScratch: async (row) => scratch?.remove(row),
  });
  const scratch = place
    ? new ScratchFolders({
        repository: context.repository,
        files: context.files,
        store,
        place,
        allowed: () => sessions.codeAllowedHere(),
        permissionMode: async () => ((await context.company.me())?.autonomous === true ? "auto" : "edits"),
        busy: (conversationId) => context.runner.isRunning(conversationId),
      })
    : null;
  scratch?.startSweeping();
  const agentBrowserOnly = inCloud && Boolean(context.config.browserExecutable) && Boolean(options.isAgentConversation);
  const browser =
    (place?.runsOn === "this_computer" || agentBrowserOnly) && scratch
      ? browserRuntime({
          dataDir: context.config.dataDir,
          approvals: context.approvals,
          privateNeedsApproval: !inCloud,
          ...(options.isAgentConversation ? { keepsProfile: options.isAgentConversation } : {}),
          ...(context.config.browserExecutable ? { executablePath: context.config.browserExecutable } : {}),
          saveDownload: (conversationId, download) =>
            isRemoteBrowsing(conversationId)
              ? Promise.reject(new Error("downloads_not_kept"))
              : scratch.keepDownload(conversationId, download.name, download.path),
        })
      : null;
  if (browser) context.shareBrowser?.(browser);
  let runtimes: Promise<Runtime[]> | null = null;
  const findRuntimesOnce = () => {
    runtimes ??= place ? findRuntimes(place, codeEnv()) : Promise.resolve([]);
    return runtimes;
  };
  const folders = new FolderService({ store, place });
  const toolSession = (row: CodeSessionRow | null) =>
    row
      ? {
          id: row.conversationId,
          workPath: row.workPath,
          folderName: row.folderPath.split(/[\\/]/).pop() || row.folderPath,
          isGit: row.isGit,
          permissionMode: row.permissionMode,
          ...(row.deviceId ? { host: hostOf(row) } : {}),
        }
      : null;
  const tools = agentTools({
    gate,
    console: agentConsole,
    workspace,
    environment: commandEnv,
    session: async (conversationId) => toolSession(await sessions.row(conversationId)),
    prepareChange: async (conversationId) => toolSession(await sessions.prepareChange(conversationId)),
  });

  const devTools = terminalTools({
    gate,
    terminals,
    session: async (conversationId) => toolSession(await sessions.row(conversationId)),
    prepareChange: async (conversationId) => toolSession(await sessions.prepareChange(conversationId)),
  });

  const recorder = new VideoRecorder();
  const studio =
    inCloud && place
      ? new VideoStudio({
          place,
          recorder,
          sources: {
            files: context.files,
            company: context.company,
            ...(options.drivePicture ? { drivePicture: options.drivePicture } : {}),
          },
        })
      : null;
  const renders = studio ? new VideoRenders(studio) : null;
  const lookTool = studio ? lookAtVideoTool({ artifacts: new ArtifactRepository(context.db), studio }) : null;
  const movieTools = inCloud
    ? videoTools({
        recorder,
        gate,
        console: agentConsole,
        workspace,
        prepareChange: async (conversationId) => toolSession(await sessions.prepareChange(conversationId)),
      })
    : [];

  const engineDeps: EngineDeps = {
    session: (conversationId) => sessions.row(conversationId),
    prepareChange: (conversationId) => sessions.prepareChange(conversationId),
    gate,
    console: agentConsole,
    bridge,
    baseUrl: context.baseUrl,
    dataDir: context.config.dataDir,
    cliSessions: store.cliSessions(),
    env: codeEnv,
    extraTools: (_conversationId, ownTools) => [
      ...(inCloud || !ownTools ? [...tools, ...devTools] : devTools),
      ...movieTools,
      ...publishTools,
    ],
    remote: inCloud,
  };

  context.runner.addAdapterResolver(async (conversationId, connection, turn) => {
    if (!(await sessions.row(conversationId))) return null;
    const engine = await sessions.engineOf(conversationId);
    if (engine !== "claude_code" && engine !== "codex") return null;
    const orgConnectionId = orgConnectionIdOf(connection.id);
    if (!orgConnectionId && connection.provider !== engine) return null;
    const base = context.connections.adapterFor(connection);
    const listed = orgConnectionId ? await context.connections.get(connection.id) : null;
    const company = orgConnectionId
      ? {
          client: context.company,
          orgConnectionId,
          ...(listed?.status === "limited" ? { limitedUntil: listed.limitResetsAt } : {}),
          smallModelId:
            (await base.listModels().catch(() => [])).find((model) => /haiku/i.test(model.modelId))?.modelId ?? null,
        }
      : undefined;
    const options = {
      deps: engineDeps,
      connectionId: connection.id,
      base,
      ...(company ? { company } : {}),
      ...(turn ? { turn } : {}),
    };
    return engine === "claude_code" ? new WorkspaceClaudeAdapter(options) : new WorkspaceCodexAdapter(options);
  });

  const github = inCloud
    ? new GitHubAccount({
        keys: context.keys,
        clientId: context.config.server?.githubClientId ?? null,
        ...(options.onGitHubLinked ? { onLinked: options.onGitHubLinked } : {}),
      })
    : null;
  const tickets = new PushTickets();
  const readTickets = new ReadTickets();
  const proxyPort = context.config.server?.gitProxyPort ?? 4311;
  let proxyReady = false;
  const proxy = github
    ? startGitProxy({ tickets, readTickets, token: () => github.token(), port: proxyPort })
        .then((started) => {
          proxyReady = true;
          return started;
        })
        .catch(() => null)
    : Promise.resolve(null);

  const publisher = new GitPublisher({
    approvals: context.approvals,
    host: workspace.processes,
    within: (root, session) => hostOf(session).within(root).processes,
    githubCli: inCloud ? () => null : () => findExecutable("gh", context.cliEnv()),
    ...(github
      ? {
          cloud: {
            account: github,
            api: new GitHubApi({ token: () => github.token() }),
            tickets,
            proxyOrigin: `http://127.0.0.1:${proxyPort}`,
            ready: () => proxyReady,
          },
        }
      : {}),
    onPullRequest: async (conversationId, pr) => {
      await store.update(conversationId, { prNumber: pr.number, prUrl: pr.url, prDraft: pr.draft });
    },
  });

  const reader = new GitReader({
    approvals: context.approvals,
    workspace,
    hostFor: hostOf,
    ...(github
      ? {
          cloud: {
            account: github,
            tickets: readTickets,
            proxyOrigin: `http://127.0.0.1:${proxyPort}`,
            ready: () => proxyReady,
          },
        }
      : {}),
  });

  const readTools = gitReadTools({
    session: (conversationId) => sessions.row(conversationId),
    prepareChange: (conversationId) => sessions.prepareChange(conversationId),
    reader,
  });

  const publishTools = [
    ...gitTools({ session: (conversationId) => sessions.row(conversationId), publisher, repositories: reader }),
    ...readTools,
  ];

  const chatCodeTools = scratch
    ? [
        startCodeWorkTool({ scratch, runtimes: findRuntimesOnce }),
        ...deferredCodeTools([...tools, ...devTools, ...movieTools, ...readTools], async (conversationId) =>
          Boolean((await sessions.row(conversationId))?.scratch),
        ),
      ]
    : [];

  const chatContributor = async (conversationId: string) => {
    if (chatCodeTools.length === 0) return { instructions: [], tools: [] };
    const conversation = await context.repository.getConversation(conversationId);
    if (conversation?.kind !== "chat" || (await store.get(conversationId))) return { instructions: [], tools: [] };
    if (!(await sessions.codeAllowedHere())) return { instructions: [], tools: [] };
    const autonomous = (await context.company.me().catch(() => null))?.autonomous === true;
    return { instructions: [scratchInstructions({ autonomous, videos: movieTools.length > 0 })], tools: chatCodeTools };
  };

  const suggestion = async (conversationId: string) => {
    const conversation = await context.repository.getConversation(conversationId);
    const messages = await context.repository.listMessages(conversationId);
    const last = [...messages].reverse().find((message) => message.role === "assistant" && message.status === "done");
    const texts = (last?.parts ?? []).flatMap((part) => (part.type === "text" ? [part.text.trim()] : []));
    const title = (conversation?.title ?? "").replace(/…$/, "").trim();
    return { title, body: texts[texts.length - 1] ?? "" };
  };

  const capabilities = async () => {
    const connections = await context.connections.list();
    const ready = connections.filter((connection) => connection.status !== "error");
    return {
      local: place?.runsOn === "this_computer",
      cloud: inCloud ? { available: true, reason: "" } : { available: false, reason: "server_not_set_up" },
      engines: {
        claude_code: {
          supported: supportedEngines.has("claude_code"),
          connected: ready.some((connection) => enginesForConnection(connection).includes("claude_code")),
        },
        codex: {
          supported: supportedEngines.has("codex"),
          connected: ready.some((connection) => enginesForConnection(connection).includes("codex")),
        },
        moss_agent: {
          supported: supportedEngines.has("moss_agent"),
          connected: ready.some(
            (connection) =>
              connection.kind === "api_key" ||
              connection.kind === "local" ||
              (connection.kind === "company" && enginesForConnection(connection).includes("moss_agent")),
          ),
        },
      },
    };
  };

  const macForBrowser = async (
    hub: ExecutorHub,
    conversationId: string,
  ): Promise<{ id: string; name: string } | null> => {
    const connected = hub.desktops();
    if (connected.length === 0) return null;
    const row = await sessions.row(conversationId).catch(() => null);
    const own = row?.deviceId ? connected.find((desktop) => desktop.id === row.deviceId) : undefined;
    const chosen = own ?? [...connected].sort((a, b) => b.connectedAt.localeCompare(a.connectedAt))[0];
    return chosen ? { id: chosen.id, name: chosen.name } : null;
  };

  return {
    copyToScratch: async (conversationId, part) => (scratch ? scratch.copyAttachment(conversationId, part) : null),
    scratchOutputs: async (conversationId, since, limits) =>
      scratch ? scratch.outputFilesSince(conversationId, since, limits) : [],
    routes: [
      {
        path: "/code",
        app: codeRoutes({
          sessions,
          folders,
          capabilities,
          publisher,
          suggestion,
          terminals,
          workspace,
          hostOf,
          github,
          scratch,
        }),
      },
      { path: "/videos", app: videoRoutes(renders) },
      { path: "/command-grants", app: commandGrantsRoutes(grants) },
      { path: "/code-mcp", app: bridge.routes(), public: true },
    ],
    contributors: [
      chatContributor,
      async () => ({
        instructions: lookTool ? [lookAtVideoInstructions] : [],
        tools: lookTool ? [lookTool] : [],
      }),
      async (conversationId) => {
        const hub = context.executor;
        const agentOwned = (await options.isAgentConversation?.(conversationId)) ?? false;
        const own = agentBrowserOnly && !agentOwned ? null : browser;
        if (!own && agentOwned) return { instructions: [], tools: [] };
        const mac = !own && hub ? await macForBrowser(hub, conversationId) : null;
        if (!own && !mac) return { instructions: [], tools: [] };
        const company = await context.company.me().catch(() => null);
        if (company && !companyAllowsBrowser(company.policies)) return { instructions: [], tools: [] };
        if (own) return { instructions: [browserInstructions()], tools: [own.tool] };
        if (!hub || !mac) return { instructions: [], tools: [] };
        return {
          instructions: [browserInstructions(mac.name)],
          tools: [macBrowserTool({ hub, deviceFor: async (id) => (await macForBrowser(hub, id))?.id ?? null })],
        };
      },
      async (conversationId) => {
        const row = await sessions.row(conversationId);
        if (!row) return { instructions: [], tools: [] };
        if (row.scratch) await scratch?.copyAttachments(conversationId).catch(() => []);
        const engine = await sessions.engineOf(conversationId);
        if (!engine) return { instructions: [], tools: [] };
        await sessions.turnStarted(conversationId);
        return {
          instructions: [codeInstructions(row, engine, { remote: inCloud })],
          tools: engine === "moss_agent" ? [...tools, ...devTools, ...movieTools, ...publishTools] : [],
        };
      },
    ],
    turnGuards: [(conversationId, model) => sessions.turnRefusal(conversationId, model)],
    upgrade: (request, socket, head) => terminals.handleUpgrade(request, socket, head),
    busyWith: () => (terminals.inUse() ? "terminal" : renders?.busy() ? "video" : null),
    close: () => {
      renders?.close();
      scratch?.close();
      void browser?.close();
      sessions.close();
      terminals.close();
      void proxy.then((started) => started?.server.close());
    },
  };
}
