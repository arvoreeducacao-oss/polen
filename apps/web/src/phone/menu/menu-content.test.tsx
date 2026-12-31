import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type {
  Approval,
  DriveShortcutList,
  ListedConversation,
  MyCompany,
  MyCompanyAgent,
  ProjectSummary,
} from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { agentKeys } from "../../screens/agents/api.ts";
import { pendingApprovalsKey } from "../../screens/approvals/pending.ts";
import { companyKeys } from "../../screens/company/api.ts";
import { shortcutKeys } from "../../screens/drive/shortcuts.ts";
import { taskKeys } from "../../screens/tasks/api.ts";
import { projectKeys } from "../../screens/work/projects/api.ts";
import { MenuContent } from "./menu-content.tsx";
import { MenuOpenerView } from "./menu-opener.tsx";

const member = {
  person: { id: "per_iara", name: "Iara Teles", email: "iara@northwind.example", role: "member" },
} as MyCompany;

const chat = (id: string, title: string, more: Partial<ListedConversation> = {}): ListedConversation => ({
  id,
  title,
  kind: "chat",
  projectId: null,
  model: null,
  effort: null,
  pinned: false,
  incognito: false,
  archivedAt: null,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T09:00:00.000Z",
  ...more,
});

const asks = (conversationId: string): Approval => ({
  id: `ask_${conversationId}`,
  conversationId,
  messageId: null,
  kind: "tool",
  title: "Gmail · Send email",
  detail: "",
  source: "Gmail",
  status: "pending",
  decision: null,
  sessionAllowed: false,
  createdAt: "2026-03-02T09:02:00.000Z",
});

const fair = { id: "prj_fair", name: "Spring fair", pinned: true } as ProjectSummary;
const stock = { itemId: "item_stock", title: "Stock", kind: "artifact", artifactKind: "react" };
const radar = { id: "agt_radar", slug: "radar", name: "Competitor radar" } as MyCompanyAgent;

type Lists = {
  chats?: ListedConversation[] | null;
  waiting?: Approval[];
  agents?: MyCompanyAgent[];
  pins?: boolean;
};

function render({ chats = [], waiting = [], agents = [], pins = false }: Lists = {}): string {
  const client = new QueryClient();
  client.setQueryData(companyKeys.me, member);
  client.setQueryData(agentKeys.mine, agents);
  client.setQueryData(taskKeys.list, []);
  client.setQueryData(pendingApprovalsKey, waiting);
  client.setQueryData(projectKeys.list, [
    { ...fair, pinned: pins },
    { ...fair, id: "prj_budget", name: "Budget", pinned: false },
  ]);
  client.setQueryData(shortcutKeys.all, {
    pins: pins ? [stock] : [],
    recent: [],
    frequent: [],
  } as unknown as DriveShortcutList);
  if (chats) client.setQueryData([...keys.conversations("recent"), "glance", 40], chats);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider locale="en">
          <MenuContent />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const groups = (html: string) => [...html.matchAll(/class="ph-under-head">([^<]*)/g)].map(([, title]) => title);

describe("the menu under the page", () => {
  it("leads to everything the bar at the foot does not have", () => {
    const html = render();
    for (const to of ["/projects", "/tasks", "/apps", "/settings", "/search", "/"])
      expect(html).toContain(`href="${to}"`);
  });

  it("shows the company's agents only to who runs one", () => {
    expect(render()).not.toContain('href="/agents/company"');
    expect(render({ agents: [radar] })).toContain('href="/agents/company"');
  });

  it("puts what waits first, what is pinned next, and the recent chats after them", () => {
    const html = render({
      chats: [
        chat("chat_quote", "Quote for the fair"),
        chat("chat_plan", "Plan of the year", { pinned: true }),
        chat("chat_trip", "Trip to Lisbon"),
      ],
      waiting: [asks("chat_quote")],
    });
    expect(groups(html)).toEqual(["Needs you", "Pinned", "Recent", "More"]);
    expect(html.indexOf("Plan of the year")).toBeLessThan(html.indexOf("Trip to Lisbon"));
    expect(html).toContain('href="/c/chat_quote#approval"');
    expect(html).not.toContain('href="/c/chat_quote"');
  });

  it("keeps what was pinned in the sidebar", () => {
    const html = render({ pins: true });
    expect(html).toContain('href="/projects/prj_fair"');
    expect(html).not.toContain('href="/projects/prj_budget"');
    expect(html).toContain('href="/drive/i/item_stock"');
  });

  it("opens the search with every older chat", () => {
    expect(render({ chats: [chat("chat_trip", "Trip to Lisbon")] })).toContain('href="/search?kind=conversation"');
  });

  it("says the chats are on their way, and shows no empty group once they arrive", () => {
    expect(render({ chats: null })).toContain('role="status"');
    expect(groups(render())).toEqual(["More"]);
  });
});

describe("the button of the menu", () => {
  const button = (waiting: number) =>
    renderToStaticMarkup(
      <I18nProvider locale="en">
        <MenuOpenerView waiting={waiting} onOpen={() => undefined} />
      </I18nProvider>,
    );

  it("counts what waits, for the eye and for a screen reader", () => {
    expect(button(3)).toContain('aria-label="Open the menu, 3 wait for you"');
    expect(button(3)).toContain('aria-hidden="true">3</span>');
    expect(button(120)).toContain(">99+</span>");
    expect(button(0)).toContain('aria-label="Open the menu"');
  });
});
