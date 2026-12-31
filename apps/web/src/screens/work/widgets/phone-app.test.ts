import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askPhoneToAdd, widgetAddingEvent } from "./phone-app.ts";

const widget = { id: "wgt_1", title: "Meetings today" };

function page(app?: { postMessage: (message: string) => void }) {
  const target = new EventTarget();
  vi.stubGlobal("window", Object.assign(target, app ? { ReactNativeWebView: app } : {}));
  return target;
}

describe("asking the phone app to add a widget to the home screen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks nobody in a browser", async () => {
    page();
    expect(await askPhoneToAdd(widget)).toBe(false);
  });

  it("says which widget, and hears that the app is adding it", async () => {
    const postMessage = vi.fn<(message: string) => void>();
    const target = page({ postMessage });
    const adding = askPhoneToAdd(widget);
    expect(JSON.parse(postMessage.mock.calls[0]![0])).toEqual({ type: "polen-widget-on-phone", ...widget });
    target.dispatchEvent(new CustomEvent(widgetAddingEvent, { detail: { id: widget.id } }));
    expect(await adding).toBe(true);
  });

  it("gives up when the app says nothing about this widget", async () => {
    const target = page({ postMessage: vi.fn() });
    const adding = askPhoneToAdd(widget);
    target.dispatchEvent(new CustomEvent(widgetAddingEvent, { detail: { id: "wgt_2" } }));
    await vi.advanceTimersByTimeAsync(600);
    expect(await adding).toBe(false);
  });
});
