import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import { CallButton } from "./call-button.tsx";
import { useCallNow, useCanCall } from "./use-call.ts";

vi.mock("./use-call.ts", () => ({
  useCallNow: vi.fn(() => ({ kind: "none" })),
  useCanCall: vi.fn(() => true),
  useOpenCall: () => () => undefined,
}));

const render = () =>
  renderToStaticMarkup(
    <I18nProvider locale="en">
      <CallButton />
    </I18nProvider>,
  );

afterEach(() => {
  vi.clearAllMocks();
});

describe("the button that calls the agent", () => {
  it("calls the agent, or goes back to the call that is going on", () => {
    expect(render()).toContain('aria-label="Call your agent"');
    vi.mocked(useCallNow).mockReturnValueOnce({ kind: "calling" });
    expect(render()).toContain('aria-label="Back to the call"');
  });

  it("does not show where there is no way to call", () => {
    vi.mocked(useCanCall).mockReturnValueOnce(false);
    expect(render()).toBe("");
  });
});
