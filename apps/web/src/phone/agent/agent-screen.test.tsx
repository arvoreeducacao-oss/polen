import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type AgentSubject,
  type Approval,
  type Message,
  type PersonalAgentState,
} from "@polen/shared";
import type { ConversationState } from "../../lib/conversation-stream.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { pendingApprovalsKey } from "../../screens/approvals/pending.ts";
import { companyKeys } from "../../screens/company/api.ts";
import { personalAgentKeys } from "../../screens/agents/personal/api.ts";
import { PhoneAgentScreen } from "./agent-screen.tsx";

const quote: AgentSubject = {
  id: "quote",
  conversationId: "chat_quote",
  title: "Quote for the fair",
  icon: "mail",
  state: "needs_you",
  statusLine: "Draft ready",
  sources: [],
  people: [],
  waitingApprovals: 1,
  themeId: null,
  createdAt: "2026-03-02T08:00:00.000Z",
  updatedAt: "2026-03-02T08:00:00.000Z",
  doneAt: null,
};

const trip: AgentSubject = { ...quote, id: "trip", conversationId: "chat_trip", title: "Trip to Lisbon" };

const on: PersonalAgentState = {
  status: "on",
  schedule: defaultAgentSchedule,
  wakeOnEvents: false,
  calls: defaultAgentCallChoices,
  timeZone: "UTC",
  homeConversationId: "home",
  capMicros: 20_000_000,
  spentMicros: 0,
  postsAlone: [],
  overCap: false,
  subjects: [quote, { ...trip, state: "working", waitingApprovals: 0, statusLine: "" }],
  themes: [],
  themeProposal: null,
  suggestions: [],
  done: [
    {
      id: "filed",
      subjectId: null,
      conversationId: "home",
      kind: "action",
      text: "Filed 11 newsletters",
      at: "2026-03-02T09:01:00.000Z",
      undoneAt: null,
    },
  ],
  now: [
    {
      conversationId: "chat_trip",
      subjectId: "trip",
      title: "Trip to Lisbon",
      step: "Comparing flights",
      done: 3,
      total: 5,
      startedAt: "2026-03-02T09:00:00.000Z",
    },
  ],
  upcoming: [],
};

const mail: Approval = {
  id: "mail",
  conversationId: "home",
  messageId: null,
  kind: "tool",
  title: "Gmail · Send email",
  detail: JSON.stringify({ to: "Dana Reyes", subject: "Fair quote", body: "Dana, here is the quote." }),
  source: "Gmail",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  alwaysAllowed: true,
  createdAt: "2026-03-02T09:02:00.000Z",
};

function said(id: string, role: "user" | "assistant", text: string, createdAt: string): Message {
  return {
    id,
    conversationId: "home",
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

const talk = [
  said("asked", "user", "Send the quote", "2026-03-02T09:00:00.000Z"),
  said("answered", "assistant", "The draft is ready.", "2026-03-02T09:00:30.000Z"),
];

function render(input: {
  agent?: Partial<PersonalAgentState>;
  messages?: Message[];
  running?: boolean;
  waiting?: Approval[];
  loaded?: boolean;
}): string {
  const client = new QueryClient();
  client.setQueryData(companyKeys.me, null);
  client.setQueryData(pendingApprovalsKey, input.waiting ?? []);
  if (input.loaded !== false) client.setQueryData(personalAgentKeys.state, { ...on, ...input.agent });
  client.setQueryData<ConversationState>(keys.conversation("home"), {
    conversation: {
      id: "home",
      title: "Your agent",
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      pinned: false,
      incognito: false,
      archivedAt: null,
      createdAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-03-02T09:00:00.000Z",
    },
    messages: input.messages ?? talk,
    running: input.running ?? false,
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/agents"]}>
        <I18nProvider locale="en">
          <PhoneAgentScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const count = (html: string, mark: string) => html.split(mark).length - 1;

describe("the agent on the phone", () => {
  it("opens with the subjects, live work first, and the talk", () => {
    const html = render({});
    expect(html.indexOf("Comparing flights, 3 of 5")).toBeGreaterThan(-1);
    expect(html.indexOf("Trip to Lisbon")).toBeLessThan(html.indexOf("Quote for the fair"));
    expect(html).toContain('href="/agents/me/subjects/quote"');
    expect(html).toContain('href="/agents/me/connectors"');
    expect(html).toContain("The draft is ready.");
    expect(html).toContain('data-el="undo"');
  });

  it("has the place that opens when a finger pulls the talk down", () => {
    expect(count(render({}), 'class="ph-pull"')).toBe(1);
  });

  it("asks for the ok inside the talk, with one main button", () => {
    const html = render({ waiting: [mail] });
    expect(html).toContain("Send an email to Dana Reyes?");
    expect(html).toContain("Dana, here is the quote.");
    expect(count(html, 'data-el="approval-primary"')).toBe(1);
    expect(html).not.toContain('data-el="look-now"');
  });

  it("offers to look now only while nothing runs and nothing waits", () => {
    expect(render({ agent: { now: [] } })).toContain('data-el="look-now"');
    expect(render({})).not.toContain('data-el="look-now"');
    expect(render({ agent: { now: [], status: "paused" } })).not.toContain('data-el="look-now"');
  });

  it("keeps a message sent while it works in the queue, with a way to take it back", () => {
    const html = render({
      running: true,
      messages: [
        said("asked", "user", "Send the quote", "2026-03-02T09:00:00.000Z"),
        { ...said("writing", "assistant", "", "2026-03-02T09:00:30.000Z"), status: "streaming" },
        said("also", "user", "Copy Iara too", "2026-03-02T09:01:00.000Z"),
      ],
    });
    expect(count(html, 'data-el="queued"')).toBe(1);
  });

  it("says why it stopped and gives the way back", () => {
    expect(render({ agent: { status: "paused" } })).toContain('data-el="agent-paused"');
    const capped = render({ agent: { overCap: true } });
    expect(capped).toContain('data-el="agent-over-cap"');
    expect(capped).toContain("Change the limit");
  });

  it("shows no box while it is off", () => {
    const html = render({ agent: { status: "off", homeConversationId: null } });
    expect(html).toContain('data-el="agent-start"');
    expect(html).not.toContain("<textarea");
  });

  it("holds the place of the talk while it loads", () => {
    const html = render({ loaded: false });
    expect(html).toContain("Loading your agent");
    expect(html).toContain("skeleton");
  });
});
