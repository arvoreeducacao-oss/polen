import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { DriveShortcutList, MyCompany, MyCompanyAgent, ProjectSummary } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { agentKeys } from "../../screens/agents/api.ts";
import { companyKeys } from "../../screens/company/api.ts";
import { shortcutKeys } from "../../screens/drive/shortcuts.ts";
import { taskKeys } from "../../screens/tasks/api.ts";
import { projectKeys } from "../../screens/work/projects/api.ts";
import { AccountPinned, AccountPlaces } from "./account-sheet.tsx";

const member = {
  person: { id: "per_iara", name: "Iara Teles", email: "iara@northwind.example", role: "member" },
} as MyCompany;

const fair: ProjectSummary = {
  id: "prj_fair",
  name: "Spring fair",
  description: "",
  instructions: "",
  model: null,
  fallback: null,
  pinned: true,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-01T10:00:00.000Z",
  chatCount: 2,
  fileCount: 0,
  lastActivityAt: "2026-03-01T10:00:00.000Z",
};

const stock: DriveShortcutList["pins"][number] = {
  itemId: "item_stock",
  title: "Stock",
  kind: "artifact",
  artifactKind: "react",
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
  pinnedAt: "2026-03-01T10:00:00.000Z",
};

const radar = { id: "agt_radar", slug: "radar", name: "Competitor radar" } as MyCompanyAgent;

function render({ agents = [], loaded = true }: { agents?: MyCompanyAgent[]; loaded?: boolean } = {}): string {
  const client = new QueryClient();
  client.setQueryData(companyKeys.me, member);
  client.setQueryData(agentKeys.mine, agents);
  if (loaded) {
    client.setQueryData(projectKeys.list, [fair, { ...fair, id: "prj_budget", name: "Budget", pinned: false }]);
    client.setQueryData(shortcutKeys.all, { pins: [stock], recent: [], frequent: [] });
    client.setQueryData(taskKeys.list, []);
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider locale="en">
          <AccountPlaces />
          <AccountPinned />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the account on the phone", () => {
  it("leads to everything the bar at the foot does not have", () => {
    const html = render();
    for (const to of ["/tasks", "/projects", "/apps"]) expect(html).toContain(`href="${to}"`);
    expect(html).toContain("Spring fair and 1 more");
    expect(html).toContain("Stock");
    expect(html).toContain("None yet");
  });

  it("keeps what was pinned in the sidebar", () => {
    const html = render();
    expect(html).toContain('href="/projects/prj_fair"');
    expect(html).not.toContain('href="/projects/prj_budget"');
    expect(html).toContain('href="/drive/i/item_stock"');
  });

  it("shows the company's agents only to who runs one", () => {
    expect(render()).not.toContain('href="/agents/company"');
    const html = render({ agents: [radar] });
    expect(html).toContain('href="/agents/company"');
    expect(html).toContain("Competitor radar");
  });

  it("does not say there is nothing before the lists arrive", () => {
    const html = render({ loaded: false });
    expect(html).not.toContain("None yet");
    expect(html).not.toContain("None opened yet");
  });
});
