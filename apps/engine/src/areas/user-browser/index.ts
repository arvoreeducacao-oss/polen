import { Hono } from "hono";
import { z } from "zod";
import {
  ForgetUserBrowserSites,
  UserBrowserAlwaysSite,
  UserBrowserSwitch,
  companyAllowsUserBrowser,
  userBrowserExtensionUrl,
  type UserBrowserStatus,
} from "@polen/shared";
import type { PromptContributor } from "../../chat/chat-service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { parseJson } from "../../http/validation.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import type { ExecutorHub } from "../../executor/hub.ts";
import { latestDesktop, remoteUserBrowserContributor } from "../../executor/desktop-user-browser.ts";
import { CanopyClient, type CanopyApi } from "./canopy-client.ts";
import { CanopyDaemon, type DaemonView, type HostLauncher } from "./daemon.ts";
import { linkedBrowserSetupTool } from "./link-setup.ts";
import { BrowserLinks } from "./links.ts";
import {
  userBrowserInstructions,
  userBrowserLinkOfferInstructions,
  userBrowserOfferInstructions,
  userBrowserSetupTool,
  userBrowserTools,
  UserBrowserSites,
  type AlwaysAllowedSites,
  type UserBrowserApprovals,
} from "./tools.ts";

export type UserBrowserOptions = {
  launcher?: HostLauncher;
  openExternal?: (url: string) => Promise<void>;
  daemon?: Pick<CanopyDaemon, "ensure" | "view" | "stop">;
  api?: CanopyApi;
};

export type UserBrowserState = "not_allowed" | "off" | "not_connected" | "ready";

export type UserBrowserHost = {
  state: () => Promise<{ state: UserBrowserState; browser: string | null }>;
  tools: (approvals: UserBrowserApprovals) => Promise<ToolHandler[]>;
  setup: (approvals: UserBrowserApprovals) => ToolHandler;
};

export type UserBrowserArea = AreaModule & { host: UserBrowserHost };

export const userBrowserSettingsKey = "user_browser";
export const userBrowserSitesKey = "user_browser_sites";
const SavedSwitch = z.object({ enabled: z.boolean().default(false) });
const SavedSites = z.object({ sites: z.array(UserBrowserAlwaysSite).catch([]).default([]) });
const rememberedSiteCount = 200;
const off: DaemonView = { phase: "off", shared: false, browser: null, failure: null };

async function companyAllows(context: AreaContext): Promise<boolean> {
  const company = await context.company.me().catch(() => null);
  return company ? companyAllowsUserBrowser(company.policies) : true;
}

function rememberedSites(context: AreaContext) {
  const saved = async () => (await context.settings.read(userBrowserSitesKey, SavedSites)).sites;
  const save = (list: UserBrowserAlwaysSite[]) => context.settings.write(userBrowserSitesKey, { sites: list });
  const always: AlwaysAllowedSites = {
    has: async (site) => (await saved()).some((entry) => entry.site === site),
    add: async (site, conversationId) => {
      const conversation = await context.repository.getConversation(conversationId).catch(() => null);
      const entry = { site, conversationTitle: conversation?.title ?? null, at: new Date().toISOString() };
      const rest = (await saved()).filter((known) => known.site !== site);
      await save([entry, ...rest].slice(0, rememberedSiteCount));
    },
  };
  return { saved, save, always };
}

function siteRoutes(sites: ReturnType<typeof rememberedSites>): Hono {
  const app = new Hono();
  app.get("/", async (c) => c.json({ sites: await sites.saved() }));
  app.delete("/", async (c) => {
    const body = await parseJson(c, ForgetUserBrowserSites);
    const kept = "all" in body ? [] : (await sites.saved()).filter((entry) => entry.site !== body.site);
    await sites.save(kept);
    return c.json({ sites: kept });
  });
  return app;
}

export function registerRemoteUserBrowser(
  context: AreaContext,
  hub: ExecutorHub,
  options: { links?: BrowserLinks } = {},
): AreaModule {
  const links = options.links ?? new BrowserLinks();
  const allowed = () => companyAllows(context);
  const onDesktop = remoteUserBrowserContributor({ hub, allowed });
  const sites = new UserBrowserSites();
  const remembered = rememberedSites(context);
  const api = links.api();
  const linkedTools = () => {
    const linked = links.latest();
    return linked
      ? userBrowserTools(linked.tools, { api, approvals: context.approvals, sites, always: remembered.always })
      : [];
  };
  const linkSetup = linkedBrowserSetupTool({ links, approvals: context.approvals, allowed, tools: linkedTools });

  const contributor: PromptContributor = async (conversationId, request) => {
    const linked = links.latest();
    if (linked) {
      if (!(await allowed())) return { instructions: [], tools: [] };
      const tools = linkedTools();
      if (tools.length > 0) return { instructions: [userBrowserInstructions(linked.browser ?? linked.name)], tools };
    }
    if (latestDesktop(hub)) return onDesktop(conversationId, request);
    if (!(await allowed())) return { instructions: [], tools: [] };
    return { instructions: [userBrowserLinkOfferInstructions()], tools: [linkSetup] };
  };

  const routes = new Hono();
  routes.get("/", (c) => c.json({ browsers: links.connected() }));

  return {
    routes: [
      { path: "/user-browser/links", app: routes },
      { path: "/user-browser/sites", app: siteRoutes(remembered) },
    ],
    contributors: [contributor],
    upgrade: (request, socket, head) => links.handleUpgrade(request, socket, head),
    close: () => links.close(),
  };
}

export function registerUserBrowser(context: AreaContext, options: UserBrowserOptions = {}): UserBrowserArea {
  const daemon =
    options.daemon ??
    new CanopyDaemon({
      launcher: options.launcher ?? { nodePath: process.execPath, nodeEnv: {} },
      warn: (message) => console.warn(message),
    });
  const api = options.api ?? new CanopyClient(() => daemon.ensure());

  const enabled = async () => (await context.settings.read(userBrowserSettingsKey, SavedSwitch)).enabled;
  const allowed = () => companyAllows(context);
  const setEnabled = async (value: boolean) => {
    await context.settings.write(userBrowserSettingsKey, { enabled: value });
    if (value) void daemon.ensure();
    else await daemon.stop();
  };
  const openExtensionPage = async () => {
    if (!options.openExternal) return false;
    try {
      await options.openExternal(userBrowserExtensionUrl);
      return true;
    } catch {
      return false;
    }
  };
  const sites = new UserBrowserSites();
  const remembered = rememberedSites(context);
  const { always } = remembered;
  const toolsWith = async (approvals: UserBrowserApprovals) =>
    userBrowserTools(await api.tools(), { api, approvals, sites, always });
  const toolset = () => toolsWith(context.approvals);
  const setupWith = (approvals: UserBrowserApprovals) =>
    userBrowserSetupTool({
      approvals,
      allowed,
      enabled,
      enable: () => setEnabled(true),
      view: () => daemon.view(),
      openExtensionPage,
      tools: () => toolsWith(approvals),
    });
  const setup = setupWith(context.approvals);

  const host: UserBrowserHost = {
    state: async () => {
      if (!(await allowed())) return { state: "not_allowed", browser: null };
      if (!(await enabled())) return { state: "off", browser: null };
      const view = await daemon.view();
      return view.phase === "ready"
        ? { state: "ready", browser: view.browser }
        : { state: "not_connected", browser: null };
    },
    tools: toolsWith,
    setup: setupWith,
  };

  const status = async (): Promise<UserBrowserStatus> => {
    const [isAllowed, isEnabled] = await Promise.all([allowed(), enabled()]);
    const view = isAllowed && isEnabled ? await daemon.view() : off;
    return { allowed: isAllowed, enabled: isEnabled, ...view, extensionUrl: userBrowserExtensionUrl };
  };

  const contributor: PromptContributor = async () => {
    if (!(await allowed())) return { instructions: [], tools: [] };
    if (!(await enabled())) return { instructions: [userBrowserOfferInstructions("off")], tools: [setup] };
    const view = await daemon.view();
    const tools = view.phase === "ready" ? await toolset().catch(() => []) : [];
    if (tools.length === 0) return { instructions: [userBrowserOfferInstructions("not_connected")], tools: [setup] };
    return { instructions: [userBrowserInstructions(view.browser)], tools };
  };

  const routes = new Hono();
  routes.get("/", async (c) => c.json({ status: await status() }));
  routes.put("/", async (c) => {
    const body = await parseJson(c, UserBrowserSwitch);
    if (body.enabled && !(await allowed())) return c.json({ error: "not_allowed" }, 403);
    await setEnabled(body.enabled);
    return c.json({ status: await status() });
  });
  routes.post("/extension", async (c) => c.json({ opened: await openExtensionPage(), url: userBrowserExtensionUrl }));
  routes.route("/sites", siteRoutes(remembered));

  void (async () => {
    if ((await enabled()) && (await allowed())) await daemon.ensure();
  })().catch(() => undefined);

  return {
    host,
    routes: [{ path: "/user-browser", app: routes }],
    contributors: [contributor],
    close: () => {
      void daemon.stop();
    },
  };
}
