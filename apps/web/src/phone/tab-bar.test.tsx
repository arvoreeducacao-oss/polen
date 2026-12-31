import { ChatCircleIcon, FolderIcon } from "@phosphor-icons/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "@polen/shared/i18n";
import { I18nProvider } from "../lib/i18n.tsx";
import { appIcons } from "./app-icons.ts";
import { agentDestination, phoneDestinations } from "./destinations.ts";
import { AgentIcon, ComposeIcon } from "./icons.tsx";
import { barForApp, PhoneTabBarView } from "./tab-bar.tsx";

const places = phoneDestinations.length;

const shapes = (markup: string) => [...markup.matchAll(/ (?:d|cx|cy|r)="[^"]+"/g)].map(([shape]) => shape.trim());
const shapesOf = (icon: ReactElement) => shapes(renderToStaticMarkup(icon));

function drawn() {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <MemoryRouter>
        <PhoneTabBarView here={agentDestination} waiting={3} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("the bar at the foot of the phone", () => {
  it("is drawn by the page in a browser", () => {
    const html = drawn();
    expect(html).toContain('class="glass-bar"');
    expect(html).toContain(">3</span>");
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("draws every place twice, and only once for a screen reader", () => {
    const [row = "", lens = ""] = drawn().split('class="glass-bar-lens"');
    expect(row.match(/<a /g)).toHaveLength(places);
    expect(lens).toMatch(/^ aria-hidden="true"/);
    expect(lens).not.toContain("<a ");
    expect(lens.match(/class="glass-bar-item"/g)).toHaveLength(places);
  });

  it.each([
    { version: 1, page: true },
    { version: 2, page: false },
  ])("with the bar $version of the app, the page draws its own: $page", ({ version, page }) => {
    vi.stubGlobal("window", { toolsAppBar: { version, show: () => undefined, hide: () => undefined } });
    expect(drawn().includes("glass-bar")).toBe(page);
  });

  it("hands the app the same places and the same count", () => {
    const bar = barForApp({ here: agentDestination, waiting: 3, name: (key) => translate("en", key) });
    expect(bar.items.map(({ id }) => id)).toEqual(phoneDestinations.map(({ id }) => id));
    expect(bar.items.map(({ badge }) => badge)).toEqual([3, undefined, undefined]);
    expect(bar.active).toBe("agent");
    expect(bar.items.every(({ label }) => label.length > 0 && label.length <= 40)).toBe(true);
  });

  it("draws in the app the icons the page draws", () => {
    expect(shapes(appIcons.chats)).toEqual(shapesOf(<ChatCircleIcon weight="bold" />));
    expect(shapes(appIcons.chatsOn)).toEqual(shapesOf(<ChatCircleIcon weight="fill" />));
    expect(shapes(appIcons.drive)).toEqual(shapesOf(<FolderIcon weight="bold" />));
    expect(shapes(appIcons.driveOn)).toEqual(shapesOf(<FolderIcon weight="fill" />));
    expect(shapes(appIcons.agent)).toEqual(shapesOf(<AgentIcon />));
    expect(shapes(appIcons.compose)).toEqual(shapesOf(<ComposeIcon />));
  });

  it("sends icons made only of shapes, which is all the app accepts", () => {
    for (const icon of Object.values(appIcons)) {
      expect(icon).toMatch(
        /^<svg viewBox="[\d ]+" fill="(?:none|currentColor)">(?:<(?:path|circle) [^<>]+\/>)+<\/svg>$/,
      );
      expect(icon.length).toBeLessThan(8000);
    }
  });
});
