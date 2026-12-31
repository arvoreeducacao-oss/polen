import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, request } from "../../lib/api.ts";
import { callNow, forgetCall, hangUp, justTalked, onCall, placeCall } from "./agent-call.ts";
import { appCallEvent, type AppCall, type AppCallOutcome, type AppCallView } from "./app-call.ts";

vi.mock("../../lib/api.ts", async (original) => ({ ...(await original<object>()), request: vi.fn() }));

const id = "abcdefghijklmnopqrstuv";
const pass = { id, url: "wss://polen.northwind.example/gateway/agent-call", token: "once" };
const wanted = { title: "Your agent", locale: "en" } as const;

const view = (changes: Partial<AppCallView> = {}): AppCallView => ({
  id,
  title: "Your agent",
  subtitle: "",
  arrived: false,
  state: "answered",
  startedAt: 1_000,
  muted: false,
  speaker: false,
  weak: false,
  ...changes,
});

const hungUp = vi.fn();
const place = vi.fn<AppCall["place"]>();
let stop: () => void;

function show(next: AppCallView | null): void {
  if (window.toolsAppCall) window.toolsAppCall.view = next;
  window.dispatchEvent(new CustomEvent(appCallEvent, { detail: next }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(request).mockResolvedValue(pass);
  place.mockResolvedValue("placed");
  const app: AppCall = {
    view: null,
    place,
    hangUp: hungUp,
    mute: () => undefined,
    speaker: () => undefined,
    send: () => undefined,
    openSettings: () => undefined,
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { toolsAppCall: app }));
  stop = onCall(() => undefined);
});

afterEach(() => {
  forgetCall();
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a call to the agent", () => {
  it("asks for a pass and hands it to the app", async () => {
    await placeCall({ ...wanted, messageId: "msg_1" });
    expect(JSON.parse(String(vi.mocked(request).mock.calls[0]?.[1]?.body))).toEqual({
      locale: "en",
      messageId: "msg_1",
    });
    expect(place).toHaveBeenCalledWith({
      id,
      title: "Your agent",
      subtitle: "Pólen",
      line: { kind: "socket", url: pass.url, token: pass.token },
    });
    expect(callNow().kind).toBe("calling");
    show(view({ state: "connecting", startedAt: undefined }));
    expect(callNow()).toMatchObject({ kind: "live", view: { state: "connecting" } });
  });

  it("ends without a problem when someone hangs up", async () => {
    await placeCall(wanted);
    show(view());
    show(view({ state: "ended", ended: "hungUp", endedAt: 60_000 }));
    expect(callNow()).toMatchObject({ kind: "over", problem: null });
    forgetCall();
    expect(callNow().kind).toBe("none");
  });

  it("says that a call that was going on dropped", () => {
    show(view());
    show(view({ state: "ended", ended: "failed", endedAt: 60_000 }));
    expect(callNow()).toMatchObject({ kind: "over", problem: "dropped" });
  });

  it("says why the agent did not answer", async () => {
    await placeCall(wanted);
    const shown = { phase: "calling", words: "", said: "", cards: [], error: "agent_off" };
    show(view({ state: "ended", ended: "noAnswer", startedAt: undefined, shown }));
    expect(callNow()).toMatchObject({ kind: "over", problem: "agent_off" });
  });

  it.each<[AppCallOutcome, string]>([
    ["busy", "otherCall"],
    ["microphone", "microphone"],
    ["failed", "failed"],
  ])("turns %s from the app into %s", async (outcome, problem) => {
    place.mockResolvedValue(outcome);
    await placeCall(wanted);
    expect(callNow()).toEqual({ kind: "over", view: null, problem });
  });

  it("tells a lost connection from a refusal", async () => {
    vi.mocked(request).mockRejectedValueOnce(new ApiError(0, "offline"));
    await placeCall(wanted);
    expect(callNow()).toMatchObject({ problem: "offline" });
    vi.mocked(request).mockRejectedValueOnce(new ApiError(403, "forbidden"));
    await placeCall(wanted);
    expect(callNow()).toMatchObject({ problem: "failed" });
    expect(place).not.toHaveBeenCalled();
  });

  it("gives up when the app never shows the call", async () => {
    await placeCall(wanted);
    vi.advanceTimersByTime(20_000);
    expect(callNow()).toMatchObject({ problem: "failed" });
  });

  it("does not place a call the person gave up while the pass was on its way", async () => {
    const placing = placeCall(wanted);
    hangUp();
    await placing;
    expect(place).not.toHaveBeenCalled();
    expect(callNow().kind).toBe("none");
  });

  it("hangs up when the app places a call the person already gave up", async () => {
    let answer: (outcome: AppCallOutcome) => void = () => undefined;
    place.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const placing = placeCall(wanted);
    await vi.waitFor(() => expect(place).toHaveBeenCalled());
    hangUp();
    hungUp.mockClear();
    answer("placed");
    await placing;
    expect(hungUp).toHaveBeenCalledOnce();
  });

  it("does not place a second call over the first", async () => {
    show(view());
    await placeCall(wanted);
    expect(request).not.toHaveBeenCalled();
  });
});

describe("a call from the agent", () => {
  it("stays with the phone while it rings and shows once the person answers", () => {
    show(view({ arrived: true, state: "arriving", startedAt: undefined }));
    expect(callNow().kind).toBe("none");
    show(view({ arrived: true, state: "connecting", startedAt: undefined }));
    expect(callNow().kind).toBe("live");
  });

  it("is not called back right after the person talked", () => {
    show(view({ arrived: true, state: "ended", ended: "hungUp", endedAt: 60_000 }));
    expect(justTalked(90_000)).toBe(true);
    expect(justTalked(3_600_000)).toBe(false);
    show(view({ arrived: true, state: "ended", ended: "noAnswer", startedAt: undefined, endedAt: 60_000 }));
    expect(justTalked(90_000)).toBe(false);
  });
});
