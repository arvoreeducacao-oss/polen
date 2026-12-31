import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import type { NotifyOffer } from "../../screens/approvals/waiting-notice.tsx";
import { NotifyLineView } from "./notify-line.tsx";

const nothing = () => undefined;

const render = (offer: NotifyOffer) =>
  renderToStaticMarkup(
    <I18nProvider locale="en">
      <NotifyLineView offer={offer} onTurnOn={nothing} onNotNow={nothing} />
    </I18nProvider>,
  );

describe("the offer to turn on notifications, on the phone", () => {
  it("offers them under what waits for the person", () => {
    const html = render("offer");
    expect(html).toContain("Turn on notifications");
    expect(html).toContain("Not now");
    expect(render(null)).toBe("");
  });

  it("says when it failed and offers to try again", () => {
    const html = render("failed");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Notifications could not be turned on. Try again.");
    expect(html).toContain("Turn on notifications");
  });

  it("holds both buttons while it works", () => {
    expect(render("working").match(/disabled=""/g)).toHaveLength(2);
  });

  it("has nothing to turn on while the browser blocks them", () => {
    const html = render("blocked");
    expect(html).not.toContain("Turn on notifications");
    expect(html).toContain("Not now");
  });
});
