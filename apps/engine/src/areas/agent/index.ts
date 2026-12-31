import {
  agentDecidedTrigger,
  autoSelection,
  companyHasFeature,
  geminiLiveTokens,
  isAgentOwnRun,
  isLockedAgentTool,
  userBrowserSetupToolName,
  userBrowserToolPrefix,
  type Conversation,
  type AgentPushEvent,
  type LiveTokenMinter,
} from "@polen/shared";
import type { StoredMessage } from "../../chat/repository.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import type { MemoryStore } from "../personalize/memory/store.ts";
import type { TasksModule } from "../tasks/index.ts";
import type { WatchTools } from "./events/sources.ts";
import { mailContext, MailFollowUp } from "./events/mail-follow-up.ts";
import { AgentEventWatcher, eventsContext } from "./events/watcher.ts";
import { leanHistory } from "./history.ts";
import { AgentCaller, agentCallTool } from "./calls.ts";
import { AgentLiveBrowser, type LiveBrowserDriver } from "./live-browser.ts";
import {
  agentLearnInstruction,
  agentLearnTool,
  memoryPassInstructions,
  memoryPassToolNames,
  memoryPassTools,
} from "./memory-tools.ts";
import { agentMessageTools, agentMessagingInstruction } from "./messages.ts";
import { cardsContext, ParkedCalls, parkingTool } from "./parked-calls.ts";
import { agentRoutes } from "./routes.ts";
import { PersonalAgentService, type AgentNotifier } from "./service.ts";
import { AgentStore } from "./store.ts";
import { agentContext, agentInstructions, agentRunContext, agentTools, agentWithdrawTool } from "./tools.ts";
import { AgentCalls } from "./voice/agent-calls.ts";
import { agentVoiceRoutes } from "./voice/routes.ts";
import { AgentVoice } from "./voice/service.ts";
import type { AgentRinger } from "../../notify/agent-ringer.ts";
import { Preferences } from "../../settings/service.ts";

export function withheldFromAgent(toolName: string): boolean {
  return (
    isLockedAgentTool(toolName) || toolName.startsWith(userBrowserToolPrefix) || toolName === userBrowserSetupToolName
  );
}

export type PersonalAgentModule = AreaModule & {
  conversationIds: () => Promise<ReadonlySet<string>>;
  isMemoryPass: (conversationId: string) => Promise<boolean>;
  service: PersonalAgentService;
  watcher: AgentEventWatcher;
  voice: AgentVoice;
};

const noWatchTools: WatchTools = {
  connectors: async () => [],
  usable: async () => false,
  call: async () => ({ output: "", isError: true }),
};

export function registerPersonalAgent(
  context: AreaContext,
  options: {
    tasks: Pick<TasksModule, "agent" | "person">;
    now?: () => number;
    browser?: () => Promise<LiveBrowserDriver | null>;
    notify?: AgentNotifier | null;
    ringer?: AgentRinger | null;
    turnHoldMs?: number;
    watchTools?: WatchTools;
    memory?: MemoryStore | null;
    hiddenFromMemory?: (conversation: Conversation) => Promise<boolean>;
    liveTokens?: LiveTokenMinter;
    appTools?: (conversationId: string) => Promise<ToolHandler[]>;
    connectedApps?: () => Promise<{ name: string }[]>;
    decidedPauseMs?: number;
  },
): PersonalAgentModule {
  const now = options.now ?? Date.now;
  const store = new AgentStore(context.db);
  const voiceRef: { current: AgentVoice | null } = { current: null };
  const callerRef: { current: AgentCaller | null } = { current: null };
  const push = options.notify ?? null;
  const connectedApps = async () => {
    const apps = (await options.connectedApps?.().catch(() => [])) ?? [];
    return apps.map((app) => app.name);
  };
  const mail = new MailFollowUp({
    tools: options.watchTools ?? noWatchTools,
    selfEmail: async () => (await context.company.me())?.person.email ?? null,
    now,
  });
  const service = new PersonalAgentService({
    db: context.db,
    store,
    settings: context.settings,
    repository: context.repository,
    runner: context.runner,
    approvals: context.approvals,
    tasks: options.tasks.agent,
    person: options.tasks.person,
    now,
    send: async (conversationId, text) => {
      await context.chat.send(conversationId, {
        text,
        attachmentIds: [],
        model: { ...autoSelection },
        tools: { webSearch: false, research: false },
      });
    },
    notify: async (event) => {
      const voice = voiceRef.current;
      if (voice && (await voice.announce(event).catch(() => false))) return;
      const tell = async (news: AgentPushEvent) => push?.(voice ? voice.pushEvent(news) : news);
      if (await callerRef.current?.ring(event, tell).catch(() => false)) return;
      await tell(event);
    },
    takeCall: (conversationId) => callerRef.current?.take(conversationId) ?? null,
    ...(options.turnHoldMs !== undefined ? { turnHoldMs: options.turnHoldMs } : {}),
    mailPerson: (threadId) => mail.personOf(threadId),
    memory: options.memory ?? null,
    ...(options.hiddenFromMemory ? { hiddenFromMemory: options.hiddenFromMemory } : {}),
  });
  const voice = new AgentVoice({
    connections: context.connections,
    keys: context.keys,
    settings: context.settings,
    repository: context.repository,
    approvals: context.approvals,
    agent: service,
    isRunning: (conversationId) => context.runner.isRunning(conversationId),
    send: async (conversationId, text) => {
      await context.chat.send(conversationId, {
        text,
        attachmentIds: [],
        model: { ...autoSelection },
        origin: "dictated",
        tools: { webSearch: false, research: false },
      });
    },
    name: async () => (await context.settings.read("preferences", Preferences)).name,
    mint: options.liveTokens ?? geminiLiveTokens(),
    source: async () => {
      if (context.company.place() === null) return { kind: "own" };
      const company = await context.company.me();
      if (!company || !companyHasFeature(company, "agent-voice")) return { kind: "closed" };
      return { kind: "company", mint: (instructions) => context.company.agentVoiceToken(instructions) };
    },
    now,
  });
  voiceRef.current = voice;
  void voice.load().catch(() => undefined);
  const calls = context.config.server ? new AgentCalls({ voice }) : null;
  const caller =
    calls && options.ringer
      ? new AgentCaller({
          settings: context.settings,
          choices: async () => {
            const { calls: chosen } = await service.config();
            return { ...chosen, enabled: chosen.enabled && (await voice.status()).available };
          },
          person: options.tasks.person,
          subjectOf: (conversationId) => service.subjectInFocus(conversationId),
          ringer: options.ringer,
          book: calls,
          now,
        })
      : null;
  callerRef.current = caller;
  const watcher = new AgentEventWatcher({
    settings: context.settings,
    tools: options.watchTools ?? noWatchTools,
    decide: (body, signal) => context.company.decisions(body, signal),
    agent: () => service.config(),
    timeZone: async () => (await options.tasks.person()).timeZone,
    company: () => context.company.me(),
    overCap: () => service.overCap(),
    isRunning: (conversationId) => service.isRunning(conversationId),
    nextAgentRunAt: () => service.nextRunAt(),
    wake: () => service.wakeForEvents(),
    now,
  });
  if (options.watchTools) watcher.start();
  options.tasks.agent.onRunStart((task, conversationId) => service.onRunStart(task.prompt, conversationId));
  void service.ensureMemorySchedule().catch(() => undefined);
  const parked = new ParkedCalls({
    approvals: context.approvals,
    tools: options.appTools ?? (async () => []),
    wake: async (conversationId) => {
      if (!(await service.mayRunAlone(conversationId))) return;
      await context.chat.send(conversationId, {
        text: agentDecidedTrigger,
        attachmentIds: [],
        model: { ...autoSelection },
        tools: { webSearch: false, research: false },
      });
    },
    clean: (text) => context.runner.filtered(text),
    now,
    ...(options.decidedPauseMs !== undefined ? { pauseMs: options.decidedPauseMs } : {}),
  });
  void parked.resume().catch(() => undefined);
  const stopListening = context.approvals.onChange((approval) => {
    void service.onApproval(approval).catch(() => undefined);
    void parked.decided(approval).catch(() => undefined);
    voice.approvalChanged(approval);
  });
  context.runner.addFinalPartsFilter((conversationId, parts, messageId) =>
    service.silencedParts(conversationId, parts, messageId),
  );
  context.runner.onTurnEnd(async (event) => service.onTurnEnd(event).catch(() => undefined));
  context.runner.onTurnEnd(async (event) => parked.turnEnded(event).catch(() => undefined));
  context.runner.onTurnEnd(async (event) => voice.turnEnded(event));
  context.runner.onTurnEnd(async (event) =>
    watcher.turnEnded(event.conversationId, event.status).catch(() => undefined),
  );
  const tools = [
    ...agentTools(service),
    agentWithdrawTool((conversationId, cardId) => parked.withdraw(conversationId, cardId)),
    ...agentMessageTools((conversationId) => service.lastPersonMessageId(conversationId)),
    ...(service.memory ? [agentLearnTool(service.memory)] : []),
  ];
  const callTools = caller ? [agentCallTool(caller)] : [];
  const passTools = service.memory ? memoryPassTools(service.memory) : [];
  const live = new AgentLiveBrowser({
    driver: options.browser ?? (async () => null),
    owns: (conversationId) => service.owns(conversationId),
    stop: (conversationId) => service.stop(conversationId),
  });
  return {
    routes: [
      { path: "/agent/voice", app: agentVoiceRoutes(voice) },
      { path: "/agent", app: agentRoutes(service, live, watcher, context.chat, mail) },
    ],
    contributors: [
      async (conversationId) => {
        if (!(await service.owns(conversationId))) return { instructions: [], tools: [] };
        const person = await options.tasks.person();
        if (await service.isMemoryPass(conversationId)) {
          if (!service.memory) return { instructions: [], tools: [], withhold: () => true };
          return {
            instructions: [memoryPassInstructions({ locale: person.locale })],
            context: [await service.memory.context(person.timeZone)],
            tools: passTools,
            withhold: (toolName: string) => !memoryPassToolNames.has(toolName),
          };
        }
        const current = await service.subjectOfConversation(conversationId);
        const themes = await service.themes();
        const currentTheme = current ? null : (themes.find((theme) => theme.conversationId === conversationId) ?? null);
        const notes = current ? (await service.notes(current.id)).map((note) => note.text) : [];
        const subjects = await service.openSubjects();
        const only = current
          ? new Set([current.id])
          : currentTheme
            ? new Set(subjects.filter((subject) => subject.themeId === currentTheme.id).map((subject) => subject.id))
            : null;
        const read = await mail.read();
        const followUp = read ? mailContext({ read, subjects, only, now: now(), timeZone: person.timeZone }) : "";
        const run = await service.currentRun(conversationId);
        const ownRun = isAgentOwnRun(run) && run !== "unsent";
        const cards = cardsContext({
          waiting: await parked.waiting(conversationId),
          answers: await parked.handAnswers(conversationId),
          now: now(),
          timeZone: person.timeZone,
        });
        const calling = (await caller?.context()) ?? null;
        const arrived = eventsContext(await watcher.claim(conversationId).catch(() => []));
        const steps = agentRunContext({
          run,
          apps: await service.openedApps(conversationId, await connectedApps()),
          timeZone: person.timeZone,
        });
        return {
          instructions: [
            agentInstructions({ locale: person.locale, timeZone: person.timeZone }),
            ...(service.memory ? [agentLearnInstruction()] : []),
            agentMessagingInstruction(),
          ],
          context: [
            agentContext({
              timeZone: person.timeZone,
              now: now(),
              subjects,
              done: (await service.recentDone()).filter((entry) => entry.kind === "action"),
              current,
              currentTheme,
              themes,
              proposeThemes: await service.shouldProposeThemes(),
              suggestions: await service.suggestions(),
              dismissed: await service.dismissedSuggestions(),
              notes,
              reactions: await service.newReactions(conversationId),
              outcomes: await service.outcomes(conversationId),
              wakes: await service.plannedWakes(),
              schedule: (await service.config()).schedule,
              notebook: await service.notebook(),
              unsent: service.takeUnsent(conversationId),
            }),
            ...(calling ? [calling] : []),
            ...(cards ? [cards] : []),
            ...(followUp ? [followUp] : []),
            ...(arrived ? [arrived] : []),
            ...(steps ? [steps] : []),
          ],
          tools: calling ? [...tools, ...callTools] : tools,
          revise: (call) => service.laterOutput(call),
          withhold: withheldFromAgent,
          around: (tool) => parkingTool(tool, { approvals: context.approvals, ownRun: isAgentOwnRun(run) }),
          ...(current
            ? {}
            : { shapeHistory: (history: StoredMessage[]) => leanHistory(history, { now: now(), ownRun }) }),
          freshSession: ownRun && !current,
        };
      },
    ],
    turnGuards: [async (conversationId) => service.turnRefusal(conversationId)],
    turnHolders: [async (conversationId, text) => service.holdFor(conversationId, text)],
    queueKeepers: [async (conversationId) => service.owns(conversationId)],
    conversationIds: () => service.conversationIds(),
    isMemoryPass: (conversationId) => service.isMemoryPass(conversationId),
    service,
    watcher,
    voice,
    upgrade: (request, socket, head) => calls?.handleUpgrade(request, socket, head) ?? false,
    busyWith: () => (voice.listening() || calls?.busy() ? "voice" : parked.busy() ? "answer" : null),
    close: () => {
      calls?.close();
      stopListening();
      parked.close();
      watcher.stop();
    },
  };
}
