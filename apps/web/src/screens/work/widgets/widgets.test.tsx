import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MyPhoneWidgets, PhoneWidget, WidgetPart, WidgetView } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { AllowContent, StepsContent } from "./phone-dialog.tsx";
import { WidgetCard } from "./widget-card.tsx";
import { WidgetFace } from "./widget-face.tsx";
import { PhoneState } from "./widget-on-phone.tsx";

const next = {
  type: "next" as const,
  lead: "14:00",
  title: "Q1 plan",
  detail: "Ana and Davi",
  button: { label: "Join", link: "https://meet.example.com/2" },
};

const view: WidgetView = {
  schemaVersion: 1,
  title: "Meetings today",
  note: "2 left",
  link: null,
  readAt: "2026-12-29T15:00:00.000Z",
  faces: {
    small: [next],
    medium: [next, { type: "list", rows: [{ lead: "15:30", title: "Vendor call", detail: null, link: null }] }],
    large: [
      { type: "number", value: "18", label: "of 25" },
      { type: "progress", share: 0.72 },
      {
        type: "bars",
        bars: [
          { label: "Mon", value: "2", share: 1, marked: false },
          { label: "Tue", value: "1", share: 0.5, marked: true },
        ],
      },
    ],
  },
};

const part: WidgetPart = {
  type: "widget",
  id: "wg_1",
  status: "ready",
  title: "Meetings today",
  recipe: null,
  view,
  source: "Northwind",
};

const render = (node: ReactNode, locale: "en" | "pt-BR" = "en") =>
  renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);

describe("widget card", () => {
  it("opens in the medium size, with the other sizes and the app it came from", () => {
    const html = render(<WidgetCard part={part} />, "pt-BR");
    expect(html).toContain('data-size="medium"');
    expect(html).toContain("Vendor call");
    expect(html).toContain("De Northwind");
    expect(html).toContain('aria-pressed="true" class="on">Médio');
    expect(html).toContain("Pequeno");
    expect(html).toContain("Grande");
  });

  it("says it is building and shows nothing for one that was dropped", () => {
    const building = render(<WidgetCard part={{ ...part, status: "building", view: null }} />, "pt-BR");
    expect(building).toContain('aria-busy="true"');
    expect(building).toContain("Montando");
    expect(render(<WidgetCard part={{ ...part, status: "dropped", view: null }} />)).toBe("");
  });

  it("opens its links outside the app", () => {
    const html = render(<WidgetFace view={view} size="small" />);
    expect(html).toContain('href="https://meet.example.com/2" target="_blank" rel="noopener noreferrer"');
    expect(html).not.toContain("Ana and Davi");
    expect(html).not.toContain("2 left");
  });

  it("tells a screen reader what the drawings say", () => {
    const html = render(<WidgetFace view={view} size="large" />);
    expect(html).toContain('aria-label="72%"');
    expect(html).toContain('aria-label="Mon: 2, Tue: 1"');
  });

  it("writes the count inside the circle and the name of each part of the divided bar", () => {
    const small: WidgetView["faces"]["small"] = [
      { type: "ring", share: 0.75, center: "6/8", label: "of the month" },
      {
        type: "split",
        slices: [
          { label: "Open", value: "60", share: 0.6 },
          { label: "Others", value: "40", share: 0.4 },
        ],
      },
    ];
    const html = render(<WidgetFace view={{ ...view, faces: { ...view.faces, small } }} size="small" />);
    expect(html).toContain('aria-label="6/8, 75%"');
    expect(html).toContain("of the month");
    expect(html).toMatch(/Open<\/span><span class="wg-split-value">60/);
  });
});

describe("a widget on the phone", () => {
  const nothing = () => undefined;
  const widget: PhoneWidget = {
    id: "pw_1",
    family: "wg_1",
    revision: "wg_1",
    title: "Meetings today",
    state: "active",
    problem: null,
    readAt: null,
  };
  const state = (changes: Partial<PhoneWidget>, phones: MyPhoneWidgets["phones"] = ["ios"]) =>
    render(
      <PhoneState
        widget={{ ...widget, ...changes }}
        mine={{ widgets: [widget], phones, app: "Compass" }}
        source="Northwind"
        app="Compass"
      />,
      "pt-BR",
    );

  it("says what the widget may do before the person allows it", () => {
    const html = render(<AllowContent busy={false} error={null} onAllow={nothing} onClose={nothing} />, "pt-BR");
    expect(html).toContain("Ele só lê, com o seu acesso");
    expect(html).toContain("Várias vezes por dia");
    expect(html).toContain("Só o seu celular consegue abrir");
    expect(html.indexOf("Agora não")).toBeLessThan(html.indexOf("Permitir"));
  });

  it("shows the steps of the phone the person has, and of both when there is none yet", () => {
    const steps = (phones: ("ios" | "android")[]) =>
      render(<StepsContent title="Meetings today" app="Compass" phones={phones} onClose={nothing} />, "pt-BR");
    expect(steps(["ios"])).toContain("Adicionar Widget");
    expect(steps(["ios"])).not.toContain("Android");
    expect(steps(["ios"])).not.toContain("Abra o Compass");
    expect(steps(["android"])).toContain("toque em Widgets");
    const none = steps([]);
    expect(none).toContain("Abra o Compass no celular uma vez");
    expect(none).toContain("iPhone");
    expect(none).toContain("Android");
  });

  it("says what is happening with the widget", () => {
    expect(state({})).toContain("Lendo pela primeira vez");
    expect(state({}, [])).toContain("Falta abrir o Compass no celular");
    expect(state({}, null)).toContain("Lendo pela primeira vez");
    expect(state({ readAt: "2026-12-29T15:00:00.000Z" })).toContain("No celular, lido às");
    expect(state({ problem: "unavailable" })).toContain("A próxima leitura tenta de novo");
    expect(state({ problem: "unavailable", state: "stopped" })).toContain("Parou de ler Northwind");
    expect(state({ problem: "no_access", state: "stopped" })).toContain("você não tem mais acesso a Northwind");
  });
});
