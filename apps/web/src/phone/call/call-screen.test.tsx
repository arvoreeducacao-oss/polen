import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentCallShown, AgentVoiceCard, Approval } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { pendingApprovalsKey } from "../../screens/approvals/pending.ts";
import type { AppCallView } from "./app-call.ts";
import { callTime } from "./call-clock.tsx";
import { feltIn } from "./call-host.tsx";
import { BrokenCall, LiveCall } from "./call-screen.tsx";
import { CallStripView } from "./call-strip.tsx";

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

const card: AgentVoiceCard = { id: "mail", title: mail.title, detail: mail.detail };

const talk = (shown: Partial<AgentCallShown> = {}, changes: Partial<AppCallView> = {}): AppCallView => ({
  id: "call_1",
  title: "Your agent",
  subtitle: "",
  arrived: false,
  state: "answered",
  startedAt: Date.now() - 42_000,
  muted: false,
  speaker: true,
  weak: false,
  shown: { phase: "listening", words: "The quote is due at 11. Shall I send it?", said: "", cards: [], ...shown },
  ...changes,
});

const nothing = () => undefined;

function render(children: ReactElement): string {
  const client = new QueryClient();
  client.setQueryData(pendingApprovalsKey, [mail]);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider locale="en">{children}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const live = (view: AppCallView | null) => render(<LiveCall view={view} onLeave={nothing} onType={nothing} />);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-03-02T09:05:00.000Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the call with the agent", () => {
  it("shows what the agent said, the time and whose turn it is", () => {
    const html = live(talk());
    expect(html).toContain("The quote is due at 11. Shall I send it?");
    expect(html).toContain("0:42");
    expect(html).toContain("Go ahead");
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Speaker/);
  });

  it("only says that it is calling until the agent answers", () => {
    const html = live(null);
    expect(html).toContain("Calling");
    expect(html).not.toContain("Go ahead");
    expect(html).toContain("Hang up");
  });

  it("warns that the microphone is off", () => {
    expect(live(talk({}, { muted: true }))).toContain("Your microphone is off");
  });

  it("answers a request with buttons, in the words of the request", () => {
    const html = live(talk({ cards: [card, { ...card, id: "other" }, card] }));
    expect(html).toContain("Dana Reyes");
    expect(html).toContain("Fair quote");
    expect(html).toContain("Send");
    expect(html).toContain("Not now");
    expect(html).toContain("2 more are waiting");
    expect(html).not.toContain("Always allow");
    expect(html).not.toContain("&quot;body&quot;");
  });

  it("never shows the raw request while the page does not know it yet", () => {
    const html = live(talk({ cards: [{ ...card, id: "unknown" }] }));
    expect(html).toContain("Gmail · Send email");
    expect(html).not.toContain("&quot;body&quot;");
  });

  it("offers to allow for good only when the request can", () => {
    expect(live(talk({ cards: [{ ...card, offersAlways: true }] }))).toContain("Always allow");
  });

  it("opens on its own screen what cannot be answered in the call", () => {
    const html = live(talk({ cards: [{ ...card, needsScreen: true }] }));
    expect(html).toContain("Open the request");
    expect(html).toContain("This one needs your touch");
    expect(html).not.toContain(">Send<");
  });
});

describe("a call that did not work", () => {
  const broken = (problem: Parameters<typeof BrokenCall>[0]["problem"], view: AppCallView | null = null) =>
    render(<BrokenCall view={view} problem={problem} onLeave={nothing} onAgain={nothing} />);

  it("keeps the way back to the conversation when it drops", () => {
    const from = Date.now() - 60_000;
    const html = broken("dropped", talk({}, { state: "ended", startedAt: from, endedAt: from + 111_000 }));
    expect(html).toContain("The call dropped");
    expect(html).toContain("1:51");
    expect(html).toContain("Read the conversation");
    expect(html).toContain("Call again");
  });

  it("takes the person to the settings when the microphone is blocked", () => {
    const html = broken("microphone");
    expect(html).toContain("Open Settings");
    expect(html).not.toContain("Call again");
  });

  it("does not offer to call again what would fail again", () => {
    const html = broken("agent_off");
    expect(html).toContain("Your agent is off");
    expect(html).not.toContain("Call again");
    expect(html).toContain("Open the agent");
  });
});

describe("the call while the person uses the rest", () => {
  it("shows the time and that something needs the person", () => {
    const html = render(<CallStripView now={{ kind: "live", view: talk({ cards: [card] }) }} />);
    expect(html).toContain('href="/agents/voice"');
    expect(html).toMatch(/0:42<\/span>, Needs you/);
  });

  it("can be given up while it calls", () => {
    const html = render(<CallStripView now={{ kind: "calling" }} />);
    expect(html).toContain("Hang up");
    expect(html).not.toContain("Mute");
  });
});

describe("the touch of a call", () => {
  it("follows who is talking, the request on top and a call that failed", () => {
    expect(feltIn({ kind: "calling" })).toEqual({ talking: null, card: null, problem: false });
    expect(feltIn({ kind: "live", view: talk({ cards: [card] }) })).toEqual({
      talking: "call_1",
      card: "mail",
      problem: false,
    });
    expect(feltIn({ kind: "over", view: null, problem: "failed" }).problem).toBe(true);
  });
});

describe("the time of a call", () => {
  it.each([
    [0, "0:00"],
    [42_900, "0:42"],
    [130_000, "2:10"],
    [3_725_000, "1:02:05"],
  ])("writes %i ms as %s", (ms, text) => {
    expect(callTime(ms)).toBe(text);
  });
});
