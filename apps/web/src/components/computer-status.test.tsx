import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computerStatusOf, type ComputerStatus } from "../lib/computer-update.ts";
import { I18nProvider } from "../lib/i18n.tsx";
import { ComputerStatusView } from "./computer-status.tsx";

function render(status: ComputerStatus, options: { locale?: "en" | "pt-BR"; collapsed?: boolean } = {}): string {
  return renderToStaticMarkup(
    <I18nProvider locale={options.locale ?? "en"}>
      <ComputerStatusView status={status} collapsed={options.collapsed ?? false} />
    </I18nProvider>,
  );
}

describe("what the sidebar says about the server", () => {
  it("tells an update apart from waking up", () => {
    expect(computerStatusOf("ready", false, false)).toBe("ready");
    expect(computerStatusOf("ready", false, true)).toBe("updating");
    expect(computerStatusOf("starting", true, false)).toBe("updating");
    expect(computerStatusOf("starting", false, false)).toBe("starting");
    expect(computerStatusOf("unavailable", true, true)).toBe("unavailable");
  });

  it("shows nothing while everything works", () => {
    expect(render("ready")).toBe("");
  });

  it("is one line with nothing to press while it updates or wakes up", () => {
    expect(render("updating")).toContain("Updating Pólen");
    expect(render("starting")).toContain("Getting Pólen ready");
    expect(render("updating")).toContain('role="status"');
    expect(render("updating")).not.toContain("<button");
  });

  it("keeps its name on the collapsed rail", () => {
    expect(render("updating", { collapsed: true })).toContain('title="Updating Pólen"');
    expect(render("unavailable", { collapsed: true })).toContain('aria-label="Pólen did not answer. Try now"');
  });

  it("becomes a card with a way out when there is no answer", () => {
    const html = render("unavailable");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Pólen did not answer");
    expect(html).toContain("Try now");
  });

  it("never calls the server the person's computer", () => {
    for (const status of ["updating", "starting", "unavailable"] as const) {
      expect(render(status, { locale: "pt-BR" })).toContain("Pólen");
      expect(render(status, { locale: "pt-BR" })).not.toMatch(/computador/i);
    }
  });
});
