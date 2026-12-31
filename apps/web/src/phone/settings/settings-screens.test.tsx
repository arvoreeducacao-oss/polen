import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { Connection, Memory, MyCompany, Skill, WebSession } from "@polen/shared";
import type { Preferences } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { sessionsKey } from "../../screens/approvals/sessions.ts";
import { companyKeys } from "../../screens/company/api.ts";
import { personalizeKeys } from "../../screens/personalize/api.ts";
import { PhoneCompanyScreen } from "./company-screen.tsx";
import { PhoneGeneralForm } from "./general-form.tsx";
import { CompanyHome } from "./routes.tsx";
import { PhoneSettingsPage } from "./settings-page.tsx";
import { PhoneSettingsScreen } from "./settings-screen.tsx";

vi.mock("../phone-screens.ts", async (original) => ({ ...(await original<object>()), usePhoneScreens: () => true }));

const northwind = (role: "admin" | "member") =>
  ({ company: { name: "Northwind" }, person: { role } }) as unknown as MyCompany;

const session: WebSession = {
  id: "session_1",
  agent: "Safari",
  os: "iOS",
  mobile: true,
  createdAt: "2026-03-01T09:00:00.000Z",
  lastSeenAt: null,
  current: true,
  notifications: false,
};

function render(path: string, page: ReactNode, fill: (client: QueryClient) => void = () => undefined): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  client.setQueryData(keys.me, { mode: "server" });
  fill(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">{page}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the list of settings on the phone", () => {
  it("shows what is on beside each page", () => {
    const html = render("/settings", <PhoneSettingsScreen />, (client) => {
      const connections = [{ label: "Claude" }, { label: "ChatGPT" }, { label: "Claude" }] as Connection[];
      client.setQueryData(keys.connections, connections);
      client.setQueryData(personalizeKeys.connectors, { connectors: [{ enabled: true }, { enabled: false }] });
      client.setQueryData(personalizeKeys.skills, { skills: [{ enabled: true }] as Skill[], canReadFolders: false });
      client.setQueryData(personalizeKeys.companySkills, {
        skills: [
          { mode: "always", on: false },
          { mode: "optional", on: false },
        ],
      });
      client.setQueryData(personalizeKeys.memory, {
        memories: [{ id: "one" }, { id: "two" }] as Memory[],
        preferences: { enabled: true, searchHistory: true },
      });
    });
    expect(html).toContain("Claude, ChatGPT");
    expect(html).toMatch(/Connectors<\/span><\/span><span class="ph-item-value ph-cut">1</);
    expect(html).toMatch(/Skills<\/span><\/span><span class="ph-item-value ph-cut">2</);
    expect(html).toContain("2 items");
    expect(html).toContain('href="/settings/browser"');
  });

  it("starts with the person and says whether the computer is on", () => {
    const html = render("/settings", <PhoneSettingsScreen />, (client) => {
      client.setQueryData(companyKeys.me, {
        company: { name: "Northwind" },
        person: { id: "per_iara", name: "Iara Teles", role: "member" },
      });
    });
    expect(html).toContain("Iara Teles");
    expect(html).toContain("Computer on");
  });

  it("names the company only for who belongs to one, and tells an admin what waits", () => {
    expect(render("/settings", <PhoneSettingsScreen />)).not.toContain("/settings/company");
    const admin = render("/settings", <PhoneSettingsScreen />, (client) => {
      client.setQueryData(companyKeys.me, northwind("admin"));
      client.setQueryData(companyKeys.connectorRequests, [{}, {}]);
    });
    expect(admin).toContain("Manage Northwind");
    expect(admin).toContain("2 waiting");
    const member = render("/settings", <PhoneSettingsScreen />, (client) =>
      client.setQueryData(companyKeys.me, northwind("member")),
    );
    expect(member).not.toContain("Manage Northwind");
    expect(member).toContain('href="/settings/company"');
  });

  it("offers to sign out only of a device that is signed in", () => {
    expect(render("/settings", <PhoneSettingsScreen />)).not.toContain("Sign out");
    const html = render("/settings", <PhoneSettingsScreen />, (client) => client.setQueryData(sessionsKey, [session]));
    expect(html).toContain("Sign out of this device");
  });
});

describe("the pages of the company on the phone", () => {
  it("lists every page an admin has on the computer", () => {
    const html = render("/settings/company", <PhoneCompanyScreen company={northwind("admin").company} />);
    for (const page of [
      "people",
      "connections",
      "models",
      "usage",
      "audit",
      "connectors",
      "drive/sharing",
      "drive/retention",
      "drive/holds",
      "slack",
      "devices",
      "policies",
    ])
      expect(html).toContain(`href="/settings/company/${page}"`);
  });
});

describe("the way into the company on the phone", () => {
  it("waits for the company and opens its pages for an admin", () => {
    expect(render("/settings/company", <CompanyHome />)).toContain('role="status"');
    const html = render("/settings/company", <CompanyHome />, (client) =>
      client.setQueryData(companyKeys.me, northwind("admin")),
    );
    expect(html).toContain('href="/settings/company/people"');
  });

  it("offers another try when the company did not load", async () => {
    const failed = (client: QueryClient) =>
      client
        .getQueryCache()
        .build(client, { queryKey: companyKeys.me })
        .setState({ status: "error", error: new Error("no answer"), fetchStatus: "idle" });
    await vi.waitFor(() => expect(render("/settings/company", <CompanyHome />, failed)).toContain("Try again"), 10_000);
  }, 15_000);
});

describe("a page of the settings on the phone", () => {
  it("has its title, its help and its actions above what it holds", () => {
    const html = render(
      "/settings/skills",
      <PhoneSettingsPage title="Skills" help={<p>What a skill is</p>} actions={<button>New skill</button>}>
        <p>Weekly report</p>
      </PhoneSettingsPage>,
    );
    expect(html).toContain('<h1 class="ph-room-name">Skills</h1>');
    expect(html).toContain("What a skill is");
    expect(html.indexOf("New skill")).toBeLessThan(html.indexOf("Weekly report"));
  });

  it("shows the choices of the general page as they are", () => {
    const preferences: Preferences = {
      theme: "dark",
      motion: "reduced",
      locale: "pt-BR",
      name: "Iara",
      sidebarCollapsed: false,
      sidebarWidth: 280,
      autoSwitch: false,
      quickAskShortcut: "",
    };
    const html = render("/settings/general", <PhoneGeneralForm preferences={preferences} />);
    expect(html).toMatch(/aria-checked="true"[^>]*>Dark/);
    expect(html).toContain("Iara");
    expect(html).toContain("Português");
    expect(html).toContain("Reduced");
  });
});
