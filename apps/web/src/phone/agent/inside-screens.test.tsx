import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type AgentBrowserSession,
  type AgentSubject,
  type AgentSubjectDetail,
  type AgentTheme,
  type PersonalAgentState,
} from "@polen/shared";
import type { ConversationState } from "../../lib/conversation-stream.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { personalAgentKeys } from "../../screens/agents/personal/api.ts";
import { pendingApprovalsKey } from "../../screens/approvals/pending.ts";
import { companyKeys } from "../../screens/company/api.ts";
import { PhoneLiveScreen } from "./live-screen.tsx";
import { PhoneSubjectScreen } from "./subject-screen.tsx";
import { PhoneSubjectsScreen } from "./subjects-screen.tsx";
import { PhoneThemeScreen } from "./theme-screen.tsx";

const fair: AgentTheme = {
  id: "fair",
  conversationId: "chat_fair",
  name: "Spring fair",
  emoji: "🎪",
  instructions: "Copy Iara on every email",
  position: 0,
  createdAt: "2026-03-01T08:00:00.000Z",
  updatedAt: "2026-03-01T08:00:00.000Z",
};

const quote: AgentSubject = {
  id: "quote",
  conversationId: "chat_quote",
  title: "Quote for the fair",
  icon: "mail",
  state: "needs_you",
  statusLine: "Send the email to Dana",
  sources: [],
  people: [],
  waitingApprovals: 0,
  themeId: "fair",
  createdAt: "2026-03-02T08:00:00.000Z",
  updatedAt: "2026-03-02T08:00:00.000Z",
  doneAt: null,
};

const trip: AgentSubject = {
  ...quote,
  id: "trip",
  conversationId: "chat_trip",
  title: "Trip to Lisbon",
  state: "working",
  statusLine: "",
  themeId: null,
  sources: [{ app: "Gmail", title: "Fares for March", detail: "3 messages", url: "https://mail.northwind.test/1" }],
  people: [{ name: "Dana Reyes", detail: "Travel desk" }],
};

const rooms: AgentSubject = { ...quote, id: "rooms", title: "Room for 30", state: "waiting", statusLine: "" };

const agent: PersonalAgentState = {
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
  subjects: [quote, trip, rooms],
  themes: [fair],
  themeProposal: null,
  suggestions: [],
  done: [
    {
      id: "read",
      subjectId: "trip",
      conversationId: "chat_trip",
      kind: "action",
      text: "Read the travel policy",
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

const detail: AgentSubjectDetail = {
  subject: trip,
  notes: [],
  approvalIds: [],
  upcoming: [
    { at: "2026-03-02T12:00:00.000Z", kind: "task", title: "Book the seats", subjectId: "trip", taskId: null },
  ],
};

function talk(id: string): ConversationState {
  return {
    conversation: {
      id,
      title: id,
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
    messages: [],
    running: false,
  };
}

function render(path: string, changes: Partial<PersonalAgentState> = {}, sessions: AgentBrowserSession[] = []): string {
  const client = new QueryClient();
  client.setQueryData(companyKeys.me, null);
  client.setQueryData(pendingApprovalsKey, []);
  client.setQueryData(personalAgentKeys.state, { ...agent, ...changes });
  client.setQueryData(personalAgentKeys.subject("trip"), detail);
  client.setQueryData(personalAgentKeys.browser, sessions);
  for (const id of ["chat_trip", "chat_fair"]) client.setQueryData<ConversationState>(keys.conversation(id), talk(id));
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="agents/me/subjects" element={<PhoneSubjectsScreen />} />
            <Route path="agents/me/subjects/:subjectId" element={<PhoneSubjectScreen />} />
            <Route path="agents/me/live/:conversationId?" element={<PhoneLiveScreen />} />
            <Route path="agents/me/themes/:themeId" element={<PhoneThemeScreen />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const inOrder = (html: string, words: string[]) => {
  const places = words.map((word) => html.indexOf(word));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
};

const lead = (html: string) => html.slice(html.indexOf('class="ph-lead"'));

describe("the subjects on the phone", () => {
  it("puts what waits for the person above the themes", () => {
    const html = render("/agents/me/subjects");
    inOrder(html, [
      "Needs you",
      "Quote for the fair",
      "Spring fair",
      "Room for 30",
      "Other subjects",
      "Trip to Lisbon",
    ]);
    expect(html).toContain('href="/agents/me/themes/fair"');
    expect(html).toContain("Comparing flights, 3 of 5");
  });

  it("keeps a theme on the list when everything in it waits for the person", () => {
    const html = render("/agents/me/subjects", { subjects: [quote] });
    expect(html).toContain("1 needs you");
    expect(html).toContain('href="/agents/me/themes/fair"');
  });

  it("says when nothing ended today", () => {
    expect(render("/agents/me/subjects?show=done")).toContain("Nothing done today.");
  });

  it("offers the themes the agent suggests, with one main button", () => {
    const html = render("/agents/me/subjects", {
      themeProposal: {
        id: "suggested",
        conversationId: "home",
        themes: [{ name: "Travel", emoji: "✈️", instructions: "", subjectIds: ["trip"] }],
        createdAt: "2026-03-02T09:00:00.000Z",
      },
    });
    expect(html).toContain('data-el="themes-accept"');
    expect(html).toContain("Travel");
  });
});

describe("a subject on the phone", () => {
  it("shows the work, the sources and the people above the talk", () => {
    const html = render("/agents/me/subjects/trip");
    inOrder(lead(html), [
      "Read the travel policy",
      "Comparing flights, 3 of 5",
      "Book the seats",
      "Fares for March",
      "Dana Reyes",
      "Conversation",
    ]);
    expect(html).toContain('href="https://mail.northwind.test/1"');
  });

  it("opens the live work while the agent works on it", () => {
    expect(render("/agents/me/subjects/trip")).toContain('href="/agents/me/live/chat_trip"');
    expect(render("/agents/me/subjects/trip", { now: [] })).not.toContain('data-el="see-live"');
  });

  it("can be marked as done, and opened again", () => {
    expect(render("/agents/me/subjects/trip")).toContain("Mark as done");
    const ended = { ...trip, state: "done" as const, doneAt: "2026-03-02T10:00:00.000Z" };
    const html = render("/agents/me/subjects/trip", { subjects: [ended], now: [] });
    expect(html).toContain("Reopen");
    expect(html).not.toContain("Book the seats");
  });
});

describe("a theme on the phone", () => {
  it("shows its instructions and its subjects above the talk", () => {
    const html = render("/agents/me/themes/fair");
    inOrder(lead(html), ["Spring fair", "2 subjects, 1 needs you", "Copy Iara on every email", "Quote for the fair"]);
    expect(html).toContain('href="/agents/me/subjects/rooms"');
  });

  it("says when the theme is gone", () => {
    expect(render("/agents/me/themes/other")).toContain('href="/agents/me/subjects"');
  });
});

describe("the live work on the phone", () => {
  it("shows the step under way with a way to pause and to take over", () => {
    const html = render("/agents/me/live/chat_trip");
    inOrder(html, [
      "Trip to Lisbon",
      "Live, started",
      "Read the travel policy",
      "Comparing flights, 3 of 5",
      "Up next",
    ]);
    expect(html).toContain('data-el="pause"');
    expect(html).toContain('data-el="take-over"');
  });

  it("offers to give the browser back while the person holds it", () => {
    const html = render("/agents/me/live/chat_trip", { now: [] }, [{ conversationId: "chat_trip", held: true }]);
    expect(html).toContain('data-el="give-back"');
    expect(html).not.toContain('data-el="pause"');
  });

  it("rests when nothing runs, with a way to look now", () => {
    const html = render("/agents/me/live", { now: [] });
    expect(html).toContain('data-el="look-now"');
    expect(html).not.toContain('data-el="take-over"');
  });

  it("says that a page waits for the person, inside its subject", () => {
    const held = [{ conversationId: "chat_trip", held: true }];
    expect(render("/agents/me/subjects/trip", { now: [] }, held)).toContain('data-el="held-work"');
    expect(render("/agents/me/themes/fair", { now: [] }, held)).not.toContain('data-el="held-work"');
  });
});
