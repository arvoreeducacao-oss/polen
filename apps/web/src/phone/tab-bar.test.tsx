import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { translate } from "@polen/shared/i18n";
import { I18nProvider } from "../lib/i18n.tsx";
import { appIcon } from "../components/icon-paths.ts";
import { agentDestination, phoneDestinations } from "./destinations.ts";
import {
  AgentIcon,
  AppsIcon,
  ChatIcon,
  CompanyAgentsIcon,
  CompanyAgentsLineIcon,
  ComposeIcon,
  FolderIcon,
  HomeIcon,
  MenuIcon,
  PictureIcon,
  ProjectsIcon,
  ResearchIcon,
  SearchIcon,
  SettingsIcon,
  TasksIcon,
  TemporaryIcon,
} from "../components/icons.tsx";
import { barForApp, PhoneTabBarView } from "./tab-bar.tsx";

const places = phoneDestinations.length;

const paths = (markup: string) => [...markup.matchAll(/<path ([^>]*?)\/?>/g)].map(([, path]) => path);
const pathsOf = (icon: ReactElement) => paths(renderToStaticMarkup(icon));

function drawn() {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <MemoryRouter>
        <PhoneTabBarView here={agentDestination} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("the bar at the foot of the phone", () => {
  it("is drawn by the page in a browser", () => {
    const html = drawn();
    expect(html).toContain('class="glass-bar"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("draws every place twice, and only once for a screen reader", () => {
    const [bar = ""] = drawn().split("</nav>");
    const [row = "", lens = ""] = bar.split('class="glass-bar-lens"');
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

  it("hands the app the same places", () => {
    const bar = barForApp({ here: agentDestination, name: (key) => translate("en", key) });
    expect(bar.items.map(({ id }) => id)).toEqual(phoneDestinations.map(({ id }) => id));
    expect(bar.active).toBe("agent");
    expect(bar.items.every(({ label }) => label.length > 0 && label.length <= 40)).toBe(true);
  });

  it("hands the app the search as the round button beside the places", () => {
    const { action } = barForApp({ here: agentDestination, name: (key) => translate("en", key) });
    expect(action).toEqual({ id: "search", label: "Search", icon: appIcon("search") });
  });

  it.each([
    { name: "chats", drawn: <ChatIcon weight="bold" /> },
    { name: "chatsOn", drawn: <ChatIcon weight="fill" /> },
    { name: "agent", drawn: <AgentIcon weight="bold" /> },
    { name: "agentOn", drawn: <AgentIcon weight="fill" /> },
    { name: "agents", drawn: <CompanyAgentsIcon /> },
    { name: "drive", drawn: <FolderIcon weight="bold" /> },
    { name: "driveOn", drawn: <FolderIcon weight="fill" /> },
    { name: "compose", drawn: <ComposeIcon /> },
    { name: "agentsLine", drawn: <CompanyAgentsLineIcon /> },
    { name: "menu", drawn: <MenuIcon /> },
    { name: "search", drawn: <SearchIcon /> },
    { name: "settings", drawn: <SettingsIcon /> },
    { name: "projects", drawn: <ProjectsIcon /> },
    { name: "tasks", drawn: <TasksIcon /> },
    { name: "apps", drawn: <AppsIcon /> },
    { name: "research", drawn: <ResearchIcon /> },
    { name: "image", drawn: <PictureIcon /> },
    { name: "temporary", drawn: <TemporaryIcon /> },
    { name: "home", drawn: <HomeIcon /> },
    { name: "homeOn", drawn: <HomeIcon weight="fill" /> },
  ] as const)("draws $name in the app as the page draws it, and only with shapes", ({ name, drawn }) => {
    const icon = appIcon(name);
    expect(paths(icon).length).toBeGreaterThan(0);
    expect(paths(icon)).toEqual(pathsOf(drawn));
    expect(icon).toMatch(/^<svg viewBox="0 0 24 24" fill="none">(?:<path [^<>]+\/>)+<\/svg>$/);
  });

  it("fills the icon of the place the person is in", () => {
    const { items } = barForApp({ here: agentDestination, name: (key) => translate("en", key) });
    expect(items.every(({ icon, iconOn }) => iconOn && iconOn !== icon)).toBe(true);
  });
});
