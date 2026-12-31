import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { AgentVoiceScreen } from "../../screens/agents/voice/agent-voice-screen.tsx";
import { placeCall } from "./agent-call.ts";
import { appCall, type AppCall } from "./app-call.ts";
import { CallButton } from "./call-button.tsx";
import { useAppCalls, useAppMayCall, useOpenCall } from "./use-call.ts";

vi.mock("./agent-call.ts", async (original) => ({ ...(await original<object>()), placeCall: vi.fn() }));
vi.mock("@tanstack/react-query", async (original) => ({ ...(await original<object>()), useQueryClient: () => ({}) }));
vi.mock("../../screens/agents/voice/api.ts", async (original) => ({
  ...(await original<object>()),
  useAgentVoice: () => ({ data: { voice: { allowed: true, available: true, agentOn: true, enabled: false } } }),
}));

const bridge: Omit<AppCall, "send"> = {
  view: null,
  place: () => Promise.resolve("failed"),
  hangUp: () => undefined,
  mute: () => undefined,
  speaker: () => undefined,
  openSettings: () => undefined,
};

const places = {
  "an app that calls the agent": { ReactNativeWebView: {}, toolsAppCall: { ...bridge, send: () => undefined } },
  "an app from before the agent could be called": { ReactNativeWebView: {}, toolsAppCall: bridge },
  "an app that has not said yet": { ReactNativeWebView: {} },
  "a browser": {},
};

function standIn(place: keyof typeof places) {
  vi.stubGlobal("window", Object.assign(new EventTarget(), places[place]));
}

function drawn(children: ReactNode, state?: object) {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <MemoryRouter initialEntries={[{ pathname: "/agents/voice", state }]}>{children}</MemoryRouter>
    </I18nProvider>,
  );
}

function seen() {
  let open: () => void = () => undefined;
  const facts = { calls: false, waits: false };
  function Probe() {
    facts.calls = useAppCalls();
    facts.waits = useAppMayCall();
    open = useOpenCall();
    return null;
  }
  drawn(<Probe />);
  return { ...facts, open };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("where the agent can be called", () => {
  it.each([
    { place: "an app that calls the agent", calls: true, waits: true, button: true },
    { place: "an app from before the agent could be called", calls: false, waits: false, button: true },
    { place: "an app that has not said yet", calls: false, waits: true, button: false },
    { place: "a browser", calls: false, waits: false, button: false },
  ] as const)("$place: calls $calls, waits $waits, button $button", ({ place, calls, waits, button }) => {
    standIn(place);
    expect(appCall() !== null).toBe(calls);
    expect(seen()).toMatchObject({ calls, waits });
    expect(drawn(<CallButton />).includes('data-el="agent-call"')).toBe(button);
  });

  it("asks the app for a call only when the app can make it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    standIn("an app from before the agent could be called");
    seen().open();
    expect(placeCall).not.toHaveBeenCalled();
    standIn("an app that calls the agent");
    seen().open();
    expect(placeCall).toHaveBeenCalledOnce();
  });

  it("starts to talk at the first touch for who came to call, and turns on listening for the others", () => {
    standIn("an app from before the agent could be called");
    expect(drawn(<AgentVoiceScreen />, { cameFrom: "/agents" })).toContain("Talk now</button>");
    expect(drawn(<AgentVoiceScreen />)).toContain("Turn on listening mode</button>");
  });
});
