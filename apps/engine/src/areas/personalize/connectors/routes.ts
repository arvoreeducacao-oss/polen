import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  connectorCatalog,
  connectorSignInPath,
  ConnectPromptBody,
  CreateConnectorBody,
  ProjectConnectorsBody,
  projectIdPattern,
  SetToolRuleBody,
  UpdateConnectorBody,
  type Connector,
  type ConnectorResult,
  type MyCompany,
} from "@polen/shared";
import { maxDesktopReturnStateLength } from "@polen/identity/device";
import { parseJson } from "../../../http/validation.ts";
import type { KeyStore } from "../../../keystore/key-store.ts";
import {
  companyAllowsCatalogEntry,
  companyConnectorRule,
  companyOrNull,
  managedForRow,
  type CompanySource,
} from "./company-rules.ts";
import { companyCalledConnectors, provisionCompanyRows } from "./managed.ts";
import type { ConnectPrompts } from "./connect-prompts.ts";
import type { ConnectorIcons } from "./icons.ts";
import { sendConnectorSignInPage } from "../../../relay/link-page.ts";
import type { ConnectorManager, ConnectOutcome } from "./manager.ts";
import { connectorKey, forgetConnectorSecrets, type PendingSignIns } from "./oauth.ts";
import { checkConnectorUrl, splitCommandLine } from "./policy.ts";
import type { ProjectSettingsStore } from "../projects/store.ts";
import { parseTools, type ConnectorRow, type ConnectorStore } from "./store.ts";

export const signInCallbackPath = connectorSignInPath;

type Deps = {
  store: ConnectorStore;
  manager: ConnectorManager;
  projects: ProjectSettingsStore;
  keys: KeyStore;
  pending: PendingSignIns;
  mode: "local" | "server";
  fallbackOrigin: () => string;
  company?: CompanySource;
  prompts?: ConnectPrompts;
  icons?: Pick<ConnectorIcons, "resolve">;
};

const conversationIdPattern = /^[A-Za-z0-9_-]{1,80}$/;

const IconQuery = z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) });

const iconHeaders = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "content-disposition": "inline",
};

function redirectUrlFor(c: Context, fallbackOrigin: string): string {
  const origin = c.req.header("origin");
  return `${origin && /^https?:\/\//.test(origin) ? origin : fallbackOrigin}${signInCallbackPath}/callback`;
}

async function publicConnector(deps: Deps, row: ConnectorRow, company: MyCompany | null): Promise<Connector> {
  const connector = await deps.store.toPublic(row, {
    signedIn: deps.manager.isSignedIn(row.id),
    hasToken: deps.manager.hasToken(row.id),
  });
  return {
    ...connector,
    companyBlocked: !companyConnectorRule(row, company).usable,
    companyManaged: managedForRow(row, company) !== null,
  };
}

async function result(deps: Deps, id: string, outcome: ConnectOutcome | null): Promise<ConnectorResult | null> {
  const row = await deps.store.get(id);
  if (!row) return null;
  return {
    connector: await publicConnector(deps, row, await companyOrNull(deps.company)),
    authUrl: outcome?.status === "needs_auth" ? outcome.authUrl : null,
  };
}

export function connectorRoutes(deps: Deps): Hono {
  const { store, manager, keys } = deps;
  const app = new Hono();
  const usableForCompany = async (row: Parameters<typeof companyConnectorRule>[0]) =>
    companyConnectorRule(row, await companyOrNull(deps.company)).usable;

  app.get("/", async (c) => {
    const company = await companyOrNull(deps.company);
    await provisionCompanyRows(store, company);
    const rows = await store.list();
    return c.json({
      connectors: await Promise.all(rows.map((row) => publicConnector(deps, row, company))),
      company: companyCalledConnectors(company).map(({ id, name, identity, catalogId, url }) => ({
        id,
        name,
        identity,
        catalogId,
        url,
      })),
      catalog: connectorCatalog.filter(
        (entry) =>
          !entry.companyClientOnly &&
          (entry.transport === "http" || manager.canRunCommands()) &&
          companyAllowsCatalogEntry(entry.id, company),
      ),
      canRunCommands: manager.canRunCommands(),
    });
  });

  app.get("/icon", async (c) => {
    const query = IconQuery.safeParse({ url: c.req.query("url") });
    if (!query.success) return c.json({ error: "invalid_url" }, 400);
    const icon = deps.icons ? await deps.icons.resolve(query.data.url) : null;
    if (!icon) return c.json({ error: "not_found" }, 404, { "cache-control": "private, max-age=3600" });
    return c.body(new Uint8Array(icon.bytes), 200, {
      ...iconHeaders,
      "content-type": icon.contentType,
      "cache-control": "private, max-age=86400",
    });
  });

  app.post("/", async (c) => {
    const body = await parseJson(c, CreateConnectorBody);
    let row: ConnectorRow;
    if (body.transport === "http") {
      const verdict = checkConnectorUrl(body.url, deps.mode);
      if (!verdict.ok) return c.json({ error: `url_${verdict.reason}` }, 400);
      const facts = {
        catalogId: body.catalogId ?? null,
        transport: "http" as const,
        url: verdict.url.toString(),
        command: null,
        args: [],
      };
      if (!(await usableForCompany(facts))) return c.json({ error: "company_blocked" }, 403);
      row = await store.create({
        name: body.name,
        transport: "http",
        url: verdict.url.toString(),
        command: null,
        args: [],
        envNames: [],
        catalogId: body.catalogId ?? null,
      });
      if (body.token) keys.set(connectorKey(row.id, "token"), body.token);
    } else {
      if (!manager.canRunCommands()) return c.json({ error: "commands_unavailable" }, 400);
      let parts: string[];
      try {
        parts = splitCommandLine(body.command);
      } catch {
        return c.json({ error: "command_invalid" }, 400);
      }
      const [command, ...args] = parts;
      if (!command) return c.json({ error: "command_invalid" }, 400);
      const facts = { catalogId: body.catalogId ?? null, transport: "stdio" as const, url: null, command, args };
      if (!(await usableForCompany(facts))) return c.json({ error: "company_blocked" }, 403);
      const env = body.env ?? {};
      row = await store.create({
        name: body.name,
        transport: "stdio",
        url: null,
        command,
        args,
        envNames: Object.keys(env),
        catalogId: body.catalogId ?? null,
      });
      if (Object.keys(env).length > 0) keys.set(connectorKey(row.id, "env"), JSON.stringify(env));
    }
    const outcome = await manager.connect(row, { redirectUrl: redirectUrlFor(c, deps.fallbackOrigin()) });
    return c.json(await result(deps, row.id, outcome), 201);
  });

  app.post("/:id/connect", async (c) => {
    const row = await store.get(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    if (!(await usableForCompany(row))) return c.json({ error: "company_blocked" }, 403);
    if (!row.enabled) await store.update(row.id, { enabled: true });
    const outcome = await manager.connect(
      { ...row, enabled: true },
      { redirectUrl: redirectUrlFor(c, deps.fallbackOrigin()) },
    );
    return c.json(await result(deps, row.id, outcome));
  });

  app.patch("/:id", async (c) => {
    const row = await store.get(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, UpdateConnectorBody);
    if (body.enabled === true && !(await usableForCompany(row))) return c.json({ error: "company_blocked" }, 403);
    if (body.token !== undefined && row.transport === "http") {
      if (body.token === null) keys.delete(connectorKey(row.id, "token"));
      else keys.set(connectorKey(row.id, "token"), body.token);
    }
    await store.update(row.id, {
      ...(body.name ? { name: body.name } : {}),
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
    });
    let outcome: ConnectOutcome | null = null;
    const updated = await store.get(row.id);
    if (updated && body.enabled === false) await manager.disconnect(row.id);
    if (updated && updated.enabled && (body.enabled === true || body.token !== undefined)) {
      outcome = await manager.connect(updated, { redirectUrl: redirectUrlFor(c, deps.fallbackOrigin()) });
    }
    return c.json(await result(deps, row.id, outcome));
  });

  app.post("/prompts/:approvalId", async (c) => {
    if (!deps.prompts) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, ConnectPromptBody);
    const answer = await deps.prompts.act(
      c.req.param("approvalId"),
      body.action,
      redirectUrlFor(c, deps.fallbackOrigin()),
    );
    if ("error" in answer) return c.json(answer, answer.error === "company_blocked" ? 403 : 404);
    return c.json(answer);
  });

  app.put("/:id/tools/:tool", async (c) => {
    const row = await store.get(c.req.param("id"));
    if (!row) return c.json({ error: "not_found" }, 404);
    const toolName = c.req.param("tool");
    if (!parseTools(row).some((tool) => tool.name === toolName)) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, SetToolRuleBody);
    await store.setRule(row.id, toolName, body.rule);
    return c.json(await result(deps, row.id, null));
  });

  app.delete("/:id", async (c) => {
    const id = c.req.param("id");
    const existing = await store.get(id);
    if (existing && managedForRow(existing, await companyOrNull(deps.company)))
      return c.json({ error: "company_managed" }, 403);
    await manager.disconnect(id);
    forgetConnectorSecrets(keys, id);
    await store.remove(id);
    await deps.projects.forgetConnector(id);
    return c.json({ ok: true });
  });

  app.get("/projects/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!projectIdPattern.test(projectId)) return c.json({ error: "invalid_project" }, 400);
    return c.json({ connectorIds: (await deps.projects.get(projectId)).connectorIds });
  });

  app.put("/projects/:projectId", async (c) => {
    const projectId = c.req.param("projectId");
    if (!projectIdPattern.test(projectId)) return c.json({ error: "invalid_project" }, 400);
    const body = await parseJson(c, ProjectConnectorsBody);
    const known = new Set((await store.list()).map((row) => row.id));
    const connectorIds = body.connectorIds ? body.connectorIds.filter((id) => known.has(id)) : null;
    return c.json({ connectorIds: (await deps.projects.setConnectors(projectId, connectorIds)).connectorIds });
  });

  return app;
}

const CallbackQuery = z.object({
  state: z.string().min(10).max(maxDesktopReturnStateLength),
  code: z.string().min(1).max(4000).optional(),
  error: z.string().max(200).optional(),
});

export function signInCallbackRoutes(deps: Pick<Deps, "store" | "manager" | "pending" | "prompts">): Hono {
  const app = new Hono();
  app.get("/callback", async (c) => {
    const query = CallbackQuery.safeParse({
      state: c.req.query("state"),
      code: c.req.query("code"),
      error: c.req.query("error"),
    });
    const back = (connectorId: string | null, failed: boolean, conversationId: string | null = null) => {
      const search = new URLSearchParams({
        ...(connectorId && !conversationId ? { selected: connectorId } : {}),
        ...(failed ? { signIn: "failed" } : {}),
      }).toString();
      const path =
        conversationId && conversationIdPattern.test(conversationId)
          ? `/c/${encodeURIComponent(conversationId)}`
          : "/settings/connectors";
      return c.redirect(search ? `${path}?${search}` : path);
    };
    if (!query.success) return back(null, true);
    const pending = deps.pending.take(query.data.state);
    if (!pending) return back(null, true);
    const { connectorId, conversationId, returned } = pending;
    const finish = (failed: boolean) =>
      returned
        ? sendConnectorSignInPage(c, failed ? "failed" : "connected")
        : back(connectorId, failed, conversationId);
    const row = await deps.store.get(connectorId);
    if (!row || !query.data.code || query.data.error) return finish(true);
    const outcome = await deps.manager.finishSignIn(row, query.data.code);
    if (outcome.status === "ready") await deps.prompts?.signedIn(connectorId);
    return finish(outcome.status !== "ready");
  });
  return app;
}
