import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import {
  defaultAgentCallChoices,
  defaultAgentSchedule,
  type CatalogConnector,
  type Connector,
  type PersonalAgentState,
} from "@polen/shared";
import type { Locale } from "@polen/shared/i18n";
import { I18nProvider } from "../../lib/i18n.tsx";
import { agentConnectors, connectorNeed } from "../../screens/agents/personal/agent-connectors.ts";
import { personalAgentKeys } from "../../screens/agents/personal/api.ts";
import { personalizeKeys } from "../../screens/personalize/api.ts";
import { Calls, PhoneSettingsScreen } from "./settings-screen.tsx";
import { hourOptions, placeName, spendShare, spendText } from "./settings-text.ts";

const agent: PersonalAgentState = {
  status: "on",
  schedule: { ...defaultAgentSchedule, everyHours: 2 },
  wakeOnEvents: false,
  calls: defaultAgentCallChoices,
  timeZone: "UTC",
  homeConversationId: "home",
  capMicros: 20_000_000,
  spentMicros: 6_400_000,
  postsAlone: [
    { connector: "con_chat", channelId: "C1", name: "fair", app: "Slack" },
    { connector: "con_chat", channelId: "C2", name: "news", app: "Slack" },
  ],
  overCap: false,
  subjects: [],
  themes: [],
  themeProposal: null,
  suggestions: [],
  done: [],
  now: [],
  upcoming: [],
};

const mail: Connector = {
  id: "con_mail",
  name: "Gmail",
  transport: "http",
  url: "https://mail.northwind.test/mcp",
  command: null,
  catalogId: "gmail",
  enabled: true,
  status: "ready",
  errorCode: null,
  errorDetail: null,
  signedIn: true,
  hasToken: false,
  envNames: [],
  tools: [],
  color: null,
  createdAt: "2026-03-01T08:00:00.000Z",
  companyBlocked: false,
  companyManaged: false,
};

const connectors: Connector[] = [
  mail,
  { ...mail, id: "con_chat", name: "Slack", catalogId: "slack", status: "needs_auth" },
  { ...mail, id: "con_blocked", name: "Blocked", catalogId: "blocked", companyBlocked: true },
];

const catalog: CatalogConnector[] = ["Gmail", "Notion", "Linear"].map((name) => ({
  id: name.toLowerCase(),
  name,
  transport: "http",
  url: `https://${name.toLowerCase()}.northwind.test/mcp`,
  command: null,
  color: "#333333",
  companyClientOnly: false,
}));

function render(path: string, changes: Partial<PersonalAgentState> = {}, locale: Locale = "en"): string {
  const client = new QueryClient();
  client.setQueryData(personalAgentKeys.state, { ...agent, ...changes });
  client.setQueryData(personalizeKeys.connectors, { connectors, catalog, canRunCommands: false });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale={locale}>
          <PhoneSettingsScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const path = "/agents/me/connectors";

describe("the settings of the agent on the phone", () => {
  it("shows the schedule, the reach and the spend with their values", () => {
    const html = render(path, {}, "pt-BR");
    for (const words of ["08:00", "a cada 2 h", "17:00", "descansa", "2 canais", "US$ 6,40 de US$ 20"])
      expect(html).toContain(words);
    expect(html).toContain('role="switch" aria-checked="true"');
    expect(html).toContain("Precisa entrar: Slack");
    expect(html).toContain('href="/agents/me/connectors?show=connectors"');
    expect(html).toContain("Fora do alcance dele");
  });

  it("says what paused means, and offers the limit when the month is used up", () => {
    const paused = render(path, { status: "paused" });
    expect(paused).toContain('role="switch" aria-checked="false"');
    expect(paused).toContain("does not look at your apps");
    const used = render(path, { overCap: true, spentMicros: 20_000_000, postsAlone: [] });
    expect(used).toContain('data-el="agent-over-cap"');
    expect(used).toContain("no channel");
  });

  it("lists the connectors with what each one needs, and the ones that can be connected", () => {
    const html = render(`${path}?show=connectors`);
    expect(html).toContain('href="/settings/connectors?selected=con_mail"');
    expect(html).toContain("Needs sign-in");
    expect(html).toContain('aria-label="Connect: Notion"');
    expect(html).not.toContain("Blocked");
    expect(html).not.toContain('aria-label="Connect: Gmail"');
  });
});

describe("the calls of the agent", () => {
  const calls = (enabled: boolean, onlyPressing = true) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <I18nProvider locale="en">
          <Calls
            agent={{ ...agent, homeConversationId: "home", calls: { ...agent.calls, enabled, onlyPressing } }}
            offline={false}
          />
        </I18nProvider>
      </QueryClientProvider>,
    );

  it("starts off, with nothing else to choose", () => {
    const html = calls(false);
    expect(html).toContain("Can call you");
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain("Reason");
  });

  it("shows the hours and the reason once it can call", () => {
    const html = calls(true);
    for (const words of ["08:00", "19:00", "only what is due that day"]) expect(html).toContain(words);
    expect(calls(true, false)).toContain("also what it finished");
  });

  it("stays out of the settings where the app cannot call", () => {
    expect(render(path)).not.toContain("Can call you");
  });
});

describe("the connectors of the agent", () => {
  it("searches by name and hides what the company blocked", () => {
    const found = agentConnectors({ connectors, catalog }, " li");
    expect(found.all.map((item) => item.id)).toEqual(["con_mail", "con_chat"]);
    expect(found.connected).toEqual([]);
    expect(found.available.map((item) => item.id)).toEqual(["linear"]);
  });

  it("tells a connector that is off from one that needs a sign-in", () => {
    expect(connectorNeed({ enabled: false, status: "needs_auth" })).toBe("off");
    expect(connectorNeed({ enabled: true, status: "error" })).toBe("signIn");
    expect(connectorNeed({ enabled: true, status: "ready" })).toBeNull();
  });
});

describe("the values of the settings", () => {
  it("writes money without empty cents", () => {
    expect(spendText({ spentMicros: 6_000_000, capMicros: 20_500_000 }, "en")).toEqual({ spent: "6", cap: "20.50" });
    expect(spendShare({ spentMicros: 30_000_000, capMicros: 20_000_000 })).toBe(100);
    expect(spendShare({ spentMicros: 1, capMicros: 0 })).toBe(0);
  });

  it("keeps an interval that is not among the usual ones", () => {
    expect(hourOptions([1, 2, 3, 4, 6], 5)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(hourOptions([1, 2, 3], 2)).toEqual([1, 2, 3]);
  });

  it("names a channel by its address when it has no name", () => {
    expect(placeName({ name: "fair", channelId: "C1" })).toBe("#fair");
    expect(placeName({ name: null, channelId: "C1" })).toBe("C1");
  });
});
