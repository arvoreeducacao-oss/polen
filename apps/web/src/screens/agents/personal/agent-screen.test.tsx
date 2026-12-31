import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type AgentSubject,
  type AgentSubjectDetail,
  type Approval,
  type Connector,
  type Message,
  type PersonalAgentState,
} from "@polen/shared";
import type { ConversationState } from "../../../lib/conversation-stream.ts";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { keys } from "../../../lib/queries.ts";
import { pendingApprovalsKey } from "../../approvals/pending.ts";
import { companyKeys } from "../../company/api.ts";
import { personalizeKeys } from "../../personalize/api.ts";
import { personalAgentKeys } from "./api.ts";
import { PersonalAgentScreen } from "./agent-screen.tsx";
import { connectorAbilities } from "./agent-connectors.ts";
import { AgentSettingsScreen } from "./agent-settings.tsx";
import { AgentHomeCard } from "./home-card.tsx";

const renewal: AgentSubject = {
  id: "sub_renewal",
  conversationId: "conv_renewal",
  title: "Renewal of Horizon School",
  icon: "mail",
  state: "needs_you",
  statusLine: "E-mail ready to send",
  sources: [{ app: "Gmail", title: "Kits question", detail: "yesterday, 18:00", url: "https://mail.example.com/1" }],
  people: [{ name: "Renata Lima", detail: "Horizon School" }],
  waitingApprovals: 1,
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T11:00:00.000Z",
  doneAt: null,
  themeId: null,
};

const goal: AgentSubject = {
  ...renewal,
  id: "sub_goal",
  conversationId: "conv_goal",
  title: "December goal",
  icon: "table",
  state: "working",
  statusLine: "Checking 2 of 4 states",
  sources: [],
  people: [],
  waitingApprovals: 0,
};

const onState: PersonalAgentState = {
  status: "on",
  schedule: defaultAgentSchedule,
  wakeOnEvents: false,
  calls: defaultAgentCallChoices,
  timeZone: "America/Sao_Paulo",
  homeConversationId: "conv_home",
  capMicros: 20_000_000,
  spentMicros: 1_000_000,
  postsAlone: [],
  overCap: false,
  subjects: [renewal, goal],
  themes: [],
  themeProposal: null,
  suggestions: [],
  done: [
    {
      id: "done_1",
      subjectId: null,
      conversationId: "conv_home",
      kind: "action",
      text: "archived 14 newsletters",
      at: "2026-12-05T11:00:30.000Z",
      undoneAt: null,
    },
    {
      id: "done_2",
      subjectId: null,
      conversationId: "conv_home",
      kind: "action",
      text: "summed up the meeting",
      at: "2026-12-05T11:00:40.000Z",
      undoneAt: null,
    },
  ],
  now: [
    {
      conversationId: "conv_goal",
      subjectId: "sub_goal",
      title: "Checking the December goal",
      step: null,
      done: 2,
      total: 4,
      startedAt: "2026-12-05T11:20:00.000Z",
    },
  ],
  upcoming: [{ at: "2026-12-05T17:00:00.000Z", kind: "check", title: "Check at 14:00", subjectId: null, taskId: "t1" }],
};

function message(id: string, role: "user" | "assistant", text: string, createdAt: string): Message {
  return {
    id,
    conversationId: "conv_home",
    role,
    parts: [{ type: "text", text }],
    model: null,
    modelLabel: null,
    connectionLabel: null,
    status: "done",
    errorCode: null,
    usage: null,
    compareGroup: null,
    chosen: null,
    feedback: null,
    createdAt,
  };
}

const sendApproval: Approval = {
  id: "appr_send",
  conversationId: "conv_home",
  messageId: null,
  kind: "tool",
  title: "Gmail · Send email",
  detail: JSON.stringify({
    to: "renata@northwind.example",
    subject: "Kits",
    body: "Hi Renata, the kits ship on the 6th.",
  }),
  source: "Gmail",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  alwaysAllowed: true,
  createdAt: "2026-12-05T11:31:00.000Z",
};

const releasesPlace = { connector: "company-mcp:slack", channelId: "C0RELEASES", name: null };

const postApproval: Approval = {
  ...sendApproval,
  title: "Slack · Send message",
  detail: JSON.stringify({ channel_id: "C0RELEASES", text: "Release notes are out" }),
  source: "Slack",
  alwaysAllowed: false,
  place: releasesPlace,
};

function conversation(id: string, messages: Message[]): ConversationState {
  return {
    conversation: {
      id,
      title: "Your agent",
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      pinned: false,
      incognito: false,
      archivedAt: null,
      createdAt: "2026-12-05T10:00:00.000Z",
      updatedAt: "2026-12-05T11:00:00.000Z",
    },
    messages,
    running: false,
  };
}

const gmail: Connector = {
  id: "con_gmail",
  name: "Gmail",
  transport: "http",
  url: "https://gmail.example.com/mcp",
  command: null,
  catalogId: "gmail",
  enabled: true,
  status: "ready",
  errorCode: null,
  errorDetail: null,
  signedIn: true,
  hasToken: true,
  envNames: [],
  tools: [
    {
      name: "archive_thread",
      title: "Archive thread",
      description: "",
      rule: "allow",
      readOnly: false,
      destructive: false,
    },
    { name: "send_email", title: "Send email", description: "", rule: "ask", readOnly: false, destructive: false },
    { name: "delete_thread", title: "Delete thread", description: "", rule: "ask", readOnly: false, destructive: true },
    { name: "export_all", title: "Export all", description: "", rule: "never", readOnly: true, destructive: false },
  ],
  color: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  companyBlocked: false,
  companyManaged: false,
};

function themeOf(id: string, name: string, emoji: string) {
  return {
    id,
    conversationId: `conv_${id}`,
    name,
    emoji,
    instructions: "",
    position: 0,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
  };
}

function render(
  path: string,
  state: PersonalAgentState,
  locale: "en" | "pt-BR" = "pt-BR",
  approval: Approval = sendApproval,
  home?: ConversationState,
): string {
  const client = new QueryClient();
  client.setQueryData(personalAgentKeys.state, state);
  client.setQueryData(companyKeys.me, null);
  client.setQueryData(personalizeKeys.connectors, {
    connectors: [gmail],
    catalog: [
      {
        id: "gmail",
        name: "Gmail",
        transport: "http",
        url: "https://gmail.example.com/mcp",
        command: null,
        color: "#000",
        companyClientOnly: false,
      },
      {
        id: "slack",
        name: "Slack",
        transport: "http",
        url: "https://slack.example.com/mcp",
        command: null,
        color: "#000",
        companyClientOnly: false,
      },
    ],
    canRunCommands: false,
  });
  client.setQueryData(pendingApprovalsKey, [approval]);
  client.setQueryData(
    keys.conversation("conv_home"),
    home ??
      conversation("conv_home", [
        message("m1", "user", "[agent:brief]", "2026-12-05T11:00:00.000Z"),
        message(
          "m2",
          "assistant",
          "Good morning! 1. [Renewal of Horizon School](/agents/me/subjects/sub_renewal) Renata asked about the kits.",
          "2026-12-05T11:00:01.000Z",
        ),
        message("m3", "user", "Send it to Renata", "2026-12-05T11:30:00.000Z"),
      ]),
  );
  client.setQueryData(keys.conversation("conv_renewal"), conversation("conv_renewal", []));
  client.setQueryData(keys.conversation("conv_theme_clients"), conversation("conv_theme_clients", []));
  const detail: AgentSubjectDetail = { subject: renewal, notes: [], approvalIds: ["appr_send"], upcoming: [] };
  client.setQueryData(personalAgentKeys.subject("sub_renewal"), detail);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale={locale}>
          <Routes>
            <Route path="/agents" element={<PersonalAgentScreen mode="all" />} />
            <Route path="/agents/me/subjects" element={<PersonalAgentScreen mode="list" />} />
            <Route path="/agents/me/connectors" element={<AgentSettingsScreen />} />
            <Route path="/" element={<AgentHomeCard />} />
            <Route path="/agents/me/themes/:themeId" element={<PersonalAgentScreen mode="theme" />} />
            <Route path="/agents/me/subjects/:subjectId" element={<PersonalAgentScreen mode="subject" />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("your agent", () => {
  it("keeps a message sent while the agent works in the queue, with a way to take it back", () => {
    const working = {
      ...conversation("conv_home", [
        message("m1", "user", "Prepare the Northwind meeting", "2026-12-05T11:00:00.000Z"),
        { ...message("m2", "assistant", "", "2026-12-05T11:00:01.000Z"), status: "streaming" as const },
        message("m3", "user", "Also ask Iara about the prices", "2026-12-05T11:01:00.000Z"),
      ]),
      running: true,
    };
    const html = render("/agents", onState, "pt-BR", sendApproval, working);
    expect(html).toContain("Na fila, ele lê quando terminar");
    expect(html).toContain("Tirar da fila");
    expect(html.match(/data-el="person-message-queued"/g)).toHaveLength(1);
  });

  it("lets the person create a theme even before the agent suggests one", () => {
    const html = render("/agents", { ...onState, themes: [], themeProposal: null });
    expect(html).toContain('data-el="new-theme"');
    expect(html).toContain("Novo tema");
  });

  it("offers to turn it on while it is off", () => {
    const html = render("/agents", {
      ...onState,
      status: "off",
      homeConversationId: null,
      subjects: [],
      done: [],
      now: [],
    });
    expect(html).toContain("Ligar o seu agente");
    expect(html).toContain("resumo da manhã às 08:00");
  });

  it("shows the subjects, the brief, what it did alone, the card to OK and the live work", () => {
    const html = render("/agents", onState);
    expect(html).toContain("Ligado · olha às");
    expect(html).toContain("Precisa de você");
    expect(html).toContain("Renewal of Horizon School");
    expect(html).toContain("E-mail ready to send");
    expect(html).toContain("Em andamento");
    expect(html).not.toContain('class="pa-run"');
    expect(html).toContain('class="pa-chip" href="/agents/me/subjects/sub_renewal"');
    expect(html).toContain("Fiz sozinho 2 coisas");
    expect(html).toContain("Ver e desfazer");
    expect(html).toContain("Espera o seu ok");
    expect(html).toContain("renata@northwind.example");
    expect(html).toContain("Da próxima vez, enviar sozinho");
    expect(html).toContain(">Enviar<");
    expect(html).toContain("Agora, no computador dele");
    expect(html).toContain("Checking the December goal");
    expect(html).toContain("2 de 4");
    expect(html).toContain("Assumir");
    expect(html).toContain("Próxima olhada");
  });

  it("opens a subject with its sources, people and the card filed under it", () => {
    const html = render("/agents/me/subjects/sub_renewal", onState, "en");
    expect(html).toContain("Reply about Renewal of Horizon School");
    expect(html).toContain("In this subject");
    expect(html).toContain("Kits question");
    expect(html).toContain('<a class="pa-box-row pa-source" href="https://mail.example.com/1"');
    expect(html).toContain("RL");
    expect(html).toContain(
      '<span class="pa-person-text">Renata Lima<span class="pa-next-sub">Horizon School</span></span>',
    );
    expect(html).toContain("Waiting for your ok");
    expect(html).toContain("Mark as done");
  });

  const themedState: PersonalAgentState = {
    ...onState,
    themes: [
      { ...themeOf("theme_plans", "Plans", "🎯"), position: 0 },
      { ...themeOf("theme_clients", "Clients", "🤝"), position: 1, instructions: "Always copy the lawyer." },
    ],
    subjects: onState.subjects.map((subject) =>
      subject.id === "sub_renewal" ? { ...subject, themeId: "theme_clients" } : subject,
    ),
  };

  it("groups the subjects by theme, the one that needs the person first", () => {
    const html = render("/agents", themedState, "en");
    expect(html.indexOf(">Clients<")).toBeGreaterThan(0);
    expect(html.indexOf(">Clients<")).toBeLessThan(html.indexOf(">Plans<"));
    expect(html).toContain("Other subjects");
    expect(html).toContain('href="/agents/me/themes/theme_clients"');
  });

  it("opens the conversation of a theme with its instructions and people", () => {
    const html = render("/agents/me/themes/theme_clients", themedState, "en");
    expect(html).toContain("Reply about Clients");
    expect(html).toContain("1 subject");
    expect(html).toContain("Instructions for this theme");
    expect(html).toContain("Always copy the lawyer.");
    expect(html).toContain("Renata Lima");
    expect(render("/agents/me/themes/theme_gone", themedState, "en")).toContain("This theme is not here anymore.");
  });

  it("shows the suggested themes on a card in the conversation where they were suggested", () => {
    const proposed: PersonalAgentState = {
      ...onState,
      themeProposal: {
        id: "themes_1",
        conversationId: "conv_home",
        createdAt: "2026-12-05T11:40:00.000Z",
        themes: [{ name: "Clients", emoji: "🤝", instructions: "", subjectIds: ["sub_renewal"] }],
      },
    };
    const html = render("/agents", proposed, "en");
    expect(html).toContain("Use these themes");
    expect(html).toContain("Not now");
    expect(html).toContain("Edit Clients");
    expect(render("/agents/me/subjects/sub_renewal", proposed, "en")).not.toContain("Use these themes");
  });

  it("says where the agent saved an instruction, with undo, apart from what it did alone", () => {
    const saved: PersonalAgentState = {
      ...themedState,
      done: [
        {
          id: "done_theme",
          subjectId: null,
          conversationId: "conv_theme_clients",
          kind: "theme",
          text: "Clients",
          at: "2026-12-05T11:45:00.000Z",
          undoneAt: null,
        },
      ],
    };
    const html = render("/agents/me/themes/theme_clients", saved, "en");
    expect(html).toContain("Saved in Clients");
    expect(html).not.toContain("on my own");
  });

  it("opens an artifact card beside the conversation in place of the live work", () => {
    const all = render("/agents?artifact=art_agenda", onState);
    expect(all).toContain('data-el="agent-artifact"');
    expect(all).not.toContain('data-el="work-panel"');
    const subject = render("/agents/me/subjects/sub_renewal?artifact=art_agenda", onState, "en");
    expect(subject).toContain('data-el="agent-artifact"');
    expect(render("/agents", onState)).not.toContain('data-el="agent-artifact"');
  });

  it("keeps the whole conversation at the address of the subjects list, which only the phone has", () => {
    const html = render("/agents/me/subjects", onState);
    expect(html).toContain('<span class="pa-top-title">Tudo</span>');
    expect(html).toContain('data-el="subject-sub_renewal"');
    expect(html).toContain('data-el="work-panel"');
    expect(html).not.toContain("Abertos");
  });

  it("shows the home card only while something waits for the person", () => {
    const waiting = render("/", onState);
    expect(waiting).toContain('data-el="agent-home-card"');
    expect(waiting).toContain('href="/agents/me/subjects/sub_renewal"');
    expect(waiting).toContain("1 precisa de você");
    expect(render("/", { ...onState, subjects: [] })).toBe("");
  });

  it("says when it stopped at the month's limit", () => {
    const html = render("/agents", { ...onState, overCap: true, spentMicros: 20_000_000 });
    expect(html).toContain("Parado · o limite do mês acabou");
    expect(html).toContain("o limite de US$ 20 do mês acabou");
  });

  it("shows what it does alone and what asks first per connector, the schedule, the lock and the spend", () => {
    const html = render("/agents/me/connectors", onState);
    expect(html).toContain("Conectores do seu agente");
    expect(html).toContain("Pausar tudo");
    expect(html).toContain("Conectados · 1");
    expect(html).toContain("<b>archive thread</b>");
    expect(html).toContain('<span class="ok">send email</span>');
    expect(html).not.toContain("delete thread");
    expect(html).toContain('href="/settings/connectors?selected=con_gmail"');
    expect(html).toContain("A cada 3 h");
    expect(html).toContain("Disponíveis");
    expect(html).toContain("Slack");
    expect(html).toContain("Quando ele trabalha");
    expect(html).toContain('value="08:00"');
    expect(html).toContain("Fora do alcance dele");
    expect(html).toContain("US$ 1,00 de US$ 20,00");
    expect(html).toContain("Onde ele posta sozinho");
    expect(html).toContain("Da próxima vez, enviar sozinho neste canal");
  });

  it("offers to post on its own in the channel of a message to a channel, and lists the channels it picked", () => {
    const card = render("/agents", onState, "pt-BR", postApproval);
    expect(card).toContain("Para <b>C0RELEASES</b>");
    expect(card).toContain("Da próxima vez, enviar sozinho neste canal");
    expect(card).not.toContain("Da próxima vez, enviar sozinho</label>");
    const settings = render("/agents/me/connectors", {
      ...onState,
      postsAlone: [
        { ...releasesPlace, app: "Slack" },
        { ...releasesPlace, channelId: "team-news", name: "team-news", app: "Slack" },
      ],
    });
    expect(settings).toContain("<b>C0RELEASES</b>Slack");
    expect(settings).toContain("<b>#team-news</b>Slack");
    expect(settings).toContain('aria-label="Parar de postar sozinho em #team-news"');
    expect(settings).toContain("Mensagem direta e outros canais continuam esperando o seu ok.");
  });
});

describe("connectorAbilities", () => {
  it("never lists a locked or turned off tool", () => {
    expect(connectorAbilities(gmail)).toEqual({ alone: ["archive thread"], asks: ["send email"] });
  });
});

describe("the agent on the phone's home", () => {
  it("leads to the first subject that needs the person", () => {
    const html = render("/", onState);
    expect(html).toContain("Seu agente");
    expect(html).toContain("1 precisa de você");
    expect(html).toContain("Renewal of Horizon School · E-mail ready to send");
    expect(html).toContain('href="/agents/me/subjects/sub_renewal"');
  });

  it("stays out of the way while the agent is off", () => {
    expect(render("/", { ...onState, status: "off" })).toBe("");
  });
});
