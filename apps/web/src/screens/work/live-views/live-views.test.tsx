import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { liveViewLimits, type LiveViewPart } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { LiveViewStateChip, LiveViewStateTag } from "./live-view-chip.tsx";
import { LiveViewCard, LiveViewFailure, frameHeight, liveViewVariables, numericColumns } from "./live-view-card.tsx";
import { clearLiveViewState, noteLiveViewState, pendingLiveViewState, sentLiveViewState } from "./live-view-store.ts";

const view: LiveViewPart = {
  type: "live_view",
  id: "lv_sales",
  status: "ready",
  title: "Northwind sales",
  html: "<h3>Northwind sales</h3>",
  table: {
    columns: ["Region", "Sold"],
    rows: [
      ["North", 1200.5],
      ["South", null],
    ],
  },
  source: "Northwind CRM",
};

function render(node: ReactNode, locale: "en" | "pt-BR" = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale={locale}>
        <MemoryRouter>{node}</MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("live view card", () => {
  it("shows a skeleton that says it is building while the agent writes the view", () => {
    const html = render(
      <LiveViewCard part={{ ...view, id: "draft_1", status: "building", html: "" }} conversationId="c" messageId="m" />,
      "pt-BR",
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Northwind sales");
    expect(html).toContain("Montando");
    expect(html).not.toContain("<iframe");
  });

  it("shows nothing for a view that was dropped", () => {
    expect(render(<LiveViewCard part={{ ...view, status: "dropped" }} conversationId="c" messageId="m" />)).toBe("");
  });

  it("opens a ready view in an isolated frame, with the table and Drive actions below", () => {
    const html = render(<LiveViewCard part={view} conversationId="c" messageId="m" />);
    expect(html).toContain('src="/api/live-view-frame"');
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain('title="Live view: Northwind sales"');
    expect(html).toContain('aria-label="Opening the live view"');
    expect(html).toContain("Open as spreadsheet");
    expect(html).toContain("Northwind CRM");
    expect(html).not.toContain("<script");
  });

  it("offers to open a view without data beside the chat", () => {
    const html = render(
      <LiveViewCard part={{ ...view, table: null, source: null }} conversationId="c" messageId="m" />,
    );
    expect(html).toContain("Open beside");
    expect(html).not.toContain("Open as spreadsheet");
  });

  it("falls back to the numbers in a table with a way to try again", () => {
    const html = render(
      <LiveViewFailure title="Northwind sales" table={view.table} onRetry={() => undefined} />,
      "pt-BR",
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("A tela viva não abriu");
    expect(html).toContain("Os números estão abaixo, em tabela.");
    expect(html).toContain("Tentar de novo");
    expect(html).toContain('<th scope="col">Region</th>');
    expect(html).toContain('<th scope="col" data-number="1">Sold</th>');
    expect(html).toContain("1.200,5");
    const plain = render(<LiveViewFailure title="Northwind" table={null} onRetry={() => undefined} />);
    expect(plain).toContain("It came without a table to show instead.");
    expect(plain).not.toContain("<table");
  });

  it("aligns a column as numbers only when all its values are numbers", () => {
    expect(
      numericColumns({
        columns: ["A", "B", "C"],
        rows: [
          ["x", 1, null],
          ["y", 2, "3"],
        ],
      }),
    ).toEqual([false, true, false]);
  });

  it("maps the app theme to the names the view uses and keeps the frame height in bounds", () => {
    const values: Record<string, string> = { "--text": " #111 ", "--add-ink": "#0b6b60", "--del": "#fde" };
    expect(liveViewVariables((name) => values[name] ?? "")).toEqual({
      "--text": "#111",
      "--good": "#0b6b60",
      "--bad-soft": "#fde",
    });
    expect(frameHeight(2)).toBe(liveViewLimits.minHeight);
    expect(frameHeight(99_999)).toBe(liveViewLimits.maxHeight);
    expect(frameHeight(320.4)).toBe(320);
  });
});

describe("what is on screen", () => {
  it("keeps the last state per chat and sends it without the title", () => {
    noteLiveViewState("conv_1", {
      messageId: "m",
      viewId: "lv_a",
      label: "Quarter",
      title: "Sales",
      state: { p: "q" },
    });
    noteLiveViewState("conv_1", { messageId: "m", viewId: "lv_b", label: "North", title: "Map" });
    const pending = pendingLiveViewState("conv_1");
    expect(pending?.viewId).toBe("lv_b");
    expect(sentLiveViewState(pending!)).toEqual({ messageId: "m", viewId: "lv_b", label: "North" });
    clearLiveViewState("conv_1", "lv_a");
    expect(pendingLiveViewState("conv_1")).not.toBeNull();
    clearLiveViewState("conv_1");
    expect(pendingLiveViewState("conv_1")).toBeNull();
  });

  it("labels the chip and the tag with what the person saw", () => {
    const chip = render(<LiveViewStateChip label="Quarter, North" onClear={() => undefined} />, "pt-BR");
    expect(chip).toContain("Na tela: Quarter, North");
    expect(chip).toContain('aria-label="Não mandar o que está na tela"');
    expect(render(<LiveViewStateTag label="Quarter" />)).toContain("On screen: Quarter");
  });
});
