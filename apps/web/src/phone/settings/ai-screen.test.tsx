import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { AiJobs, Connection, ModelOption, UsageReport } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { moveItem } from "../../screens/personalize/ai/connection-order.ts";
import { usedPercent } from "../../screens/personalize/ai/connection-use.ts";
import { jobModel } from "../../screens/personalize/ai/job-choice.ts";
import { compactCount, monthTotals, shiftMonth } from "../../screens/personalize/ai/spending.ts";
import { browserTimeZone, currentMonth, personalizeKeys } from "../../screens/personalize/api.ts";
import { PhoneAiScreen } from "./ai-screen.tsx";

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: "plan",
    provider: "claude_code",
    kind: "plan",
    label: "Claude",
    baseUrl: null,
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: { status: "allowed", utilization: 0.82, resetsAt: new Date().toISOString(), window: "five_hour" },
    position: 0,
    hasKey: false,
    createdAt: "2026-03-01T09:00:00.000Z",
    ...overrides,
  };
}

const key = connection({ id: "key", provider: "openai", kind: "api_key", label: "OpenAI", usageWindow: null });

const model = { connectionId: "plan", modelId: "claude-sonnet", label: "Sonnet" } as ModelOption;

const automatic: AiJobs = { chat: null, code: null, research: null, voice: null, background: null, titles: null };

const timeZone = browserTimeZone();
const month = currentMonth(timeZone);

function report(overrides: Partial<UsageReport> = {}): UsageReport {
  return {
    month,
    timeZone,
    keys: { spentMicros: 9_000_000, limitMicros: 10_000_000, state: "warning" },
    days: [{ day: `${month}-01`, costMicros: 9_000_000, inputTokens: 900, outputTokens: 100 }],
    connections: [
      {
        connectionId: "key",
        costMicros: 9_000_000,
        limitMicros: null,
        state: "none",
        inputTokens: 900,
        outputTokens: 100,
      },
    ],
    models: [
      {
        connectionId: "plan",
        modelId: "claude-sonnet",
        costMicros: null,
        replies: 1,
        inputTokens: 900,
        outputTokens: 100,
      },
    ],
    ...overrides,
  };
}

function render(connections: Connection[] | null, options: { jobs?: AiJobs; usage?: UsageReport | null } = {}): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  if (connections) client.setQueryData(keys.connections, connections);
  else
    client
      .getQueryCache()
      .build(client, { queryKey: keys.connections })
      .setState({ status: "error", error: new Error("no answer"), fetchStatus: "idle" });
  client.setQueryData(keys.models, { models: [model], connections: connections ?? [], default: null });
  client.setQueryData(keys.preferences, { autoSwitch: true });
  client.setQueryData(personalizeKeys.jobs, options.jobs ?? automatic);
  if (options.usage !== null) client.setQueryData(personalizeKeys.usage(month, timeZone), options.usage ?? report());
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/settings/ai"]}>
        <I18nProvider locale="en">
          <PhoneAiScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("how much of an AI is used", () => {
  it("reads the window of a plan, whole when the plan reached its limit", () => {
    expect(usedPercent(connection(), undefined)).toBe(82);
    expect(usedPercent(connection({ status: "limited" }), undefined)).toBe(100);
    expect(usedPercent(connection({ status: "error", errorCode: "cli_signed_out" }), undefined)).toBeNull();
  });

  it("measures a key only against its own limit", () => {
    const [usage] = report().connections;
    if (!usage) throw new Error("no usage");
    expect(usedPercent(key, usage)).toBeNull();
    expect(usedPercent(key, { ...usage, limitMicros: 0 })).toBe(100);
    expect(usedPercent(key, { ...usage, limitMicros: 18_000_000 })).toBe(50);
  });
});

describe("the parts both screens share", () => {
  it("moves an AI in the order and leaves the edges alone", () => {
    expect(moveItem(["a", "b", "c"], 2, 1)).toEqual(["a", "c", "b"]);
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });

  it("tells a model that is gone from one that was never chosen", () => {
    const chosen = { ...automatic, chat: { connectionId: "plan", modelId: "claude-sonnet" } };
    expect(jobModel(chosen, "chat", [model])).toBe(model);
    expect(jobModel(chosen, "chat", [])).toBe("missing");
    expect(jobModel(chosen, "voice", [model])).toBe("automatic");
  });

  it("adds up a month and steps over the end of the year", () => {
    expect(monthTotals(report())).toEqual({ cost: 9_000_000, tokens: 1000 });
    expect(monthTotals(undefined)).toEqual({ cost: 0, tokens: 0 });
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(compactCount(9_999, String)).toBe("9999");
  });
});

describe("AI and usage on the phone", () => {
  it("has a card for each AI, with the window, when it comes back and the spending of a key", () => {
    const html = render([connection(), key]);
    expect(html).toContain("5-hour window, 82% used");
    expect(html).toContain("Back at ");
    expect(html).toContain('data-near="true"');
    expect(html).toContain("Through your account");
    expect(html).toContain("$9.00 this month, no limit");
    expect(html).toContain('href="/connect"');
  });

  it("shows the order, the jobs, the limit of the keys and what each model did", () => {
    const html = render([connection(), key], {
      jobs: { ...automatic, voice: { connectionId: "gone", modelId: "old" } },
    });
    expect(html).toContain("Claude, OpenAI");
    expect(html.match(/Automatic</g)).toHaveLength(5);
    expect(html).toContain("No longer connected");
    expect(html).toContain("$9.00 of $10.00 used this month");
    expect(html).toContain("Claude · 1 reply · 1,000 tokens");
  });

  it("does not say what a key spent before the report arrives", () => {
    const html = render([key], { usage: null });
    expect(html).not.toContain("this month, no limit");
    expect(html).not.toContain("used this month");
  });

  it("says what is wrong with an AI", () => {
    const html = render([connection({ status: "error", errorCode: "cli_signed_out" })]);
    expect(html).toContain('data-tone="error"');
    expect(html).toContain("signed out");
  });

  it("has words for no AI and for a list that did not load", () => {
    expect(render([])).toContain('href="/connect"');
    expect(render([])).not.toContain("ph-uses");
    expect(render(null)).toContain("Your AIs did not open");
  });
});
