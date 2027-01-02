import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  AppAlwaysOnTopBody,
  AppConnectorCallBody,
  ArtifactDataKey,
  AppManifestQuery,
  AppMenuBarBody,
  AppNotifyBody,
  AppPreviewQuery,
  AppShortcutBody,
  ArtifactPreviewTheme,
  DecideAppGrantBody,
  InstallAppBody,
  declaredAsks,
  isInstallableArtifactKind,
  ArtifactDataEntry,
  hostCanGive,
  type AppDetail,
  type AppEvent,
  type AppHostSupport,
  type AppList,
  type AppPermission,
} from "@polen/shared";
import { appBridgeScript, previewSecurityPolicy } from "@polen/shared/frames";
import { parseJson } from "../../http/validation.ts";
import type { ArtifactDataStore } from "../work/artifacts/data.ts";
import type { PreviewSigner } from "../work/artifacts/preview-token.ts";
import { previewDocument } from "../work/artifacts/preview.ts";
import type { AppConnectorCalls } from "./connector-calls.ts";
import type { AppEvents } from "./events.ts";
import { isAllowed, type AppRepository, type LoadedApp } from "./repository.ts";

const DataParams = z.object({ id: z.string().min(1).max(100), key: ArtifactDataKey });
const RuleParams = z.object({
  id: z.string().min(1).max(100),
  connectorId: z.string().min(1).max(100),
  tool: z.string().min(1).max(200),
});
const PreviewParams = z.object({ id: z.string().min(1).max(100), version: z.coerce.number().int().min(1) });
const PreviewQuery = z.object({
  exp: z.coerce.number().int(),
  sig: z.string().min(1).max(100),
  theme: ArtifactPreviewTheme,
});

const keepAliveMs = 15_000;
const maxBodyBytes = 256 * 1024;

async function loadApp(c: Context, apps: AppRepository): Promise<LoadedApp | Response> {
  const loaded = await apps.get(c.req.param("id") ?? "");
  return loaded ?? c.json({ error: "not_found" }, 404);
}

function forbidden(c: Context, permission: AppPermission): Response {
  return c.json({ error: "not_allowed", permission }, 403);
}

function unavailable(c: Context, permission: AppPermission): Response {
  return c.json({ error: "unavailable", permission }, 400);
}

export function appRoutes(options: {
  apps: AppRepository;
  data: ArtifactDataStore;
  events: AppEvents;
  signer: PreviewSigner;
  connectorCalls: AppConnectorCalls;
  host: () => AppHostSupport | null;
}): Hono {
  const { apps, data, events, signer, connectorCalls, host } = options;
  const app = new Hono();
  app.use("*", bodyLimit({ maxSize: maxBodyBytes, onError: (c) => c.json({ error: "too_large" }, 413) }));
  const changed = () => events.emit({ type: "apps.changed" });

  app.get("/", async (c) => {
    const listed: AppList = { apps: await apps.list(), host: host() };
    return c.json(listed);
  });

  app.post("/", async (c) => {
    const body = await parseJson(c, InstallAppBody);
    const installed = await apps.install(body);
    if (installed.ok) {
      changed();
      return c.json({ app: installed.app }, 201);
    }
    if (installed.reason === "already_installed")
      return c.json({ error: installed.reason, appId: installed.appId }, 409);
    if (installed.reason === "not_installable") return c.json({ error: installed.reason }, 400);
    return c.json({ error: installed.reason }, 404);
  });

  app.get("/manifest", async (c) => {
    const query = AppManifestQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    const source = await apps.artifactSource(query.data.artifactId);
    if (!source) return c.json({ error: "artifact_not_found" }, 404);
    if (!isInstallableArtifactKind(source.artifact.kind)) return c.json({ error: "not_installable" }, 400);
    const declaration = declaredAsks(source.content);
    const name = source.artifact.title.trim().slice(0, 60) || source.artifact.id;
    return c.json({
      name,
      asks: declaration.asks,
      connectors: await connectorCalls.describe(declaration.connectors),
    });
  });

  app.get("/events", (c) =>
    streamSSE(c, async (stream) => {
      const queue: AppEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = events.on((event) => {
        queue.push(event);
        wake?.();
      });
      let open = true;
      stream.onAbort(() => {
        open = false;
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (open) {
        while (queue.length > 0) {
          const event = queue.shift();
          if (event) await stream.writeSSE({ data: JSON.stringify(event) });
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, keepAliveMs);
        });
        wake = null;
        if (open && queue.length === 0) await stream.writeSSE({ event: "ping", data: "{}" });
      }
    }),
  );

  app.get("/:id", async (c) => {
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    const detail: AppDetail = { app: loaded.app, host: host() };
    return c.json(detail);
  });

  app.delete("/:id", async (c) => {
    if (!(await apps.remove(c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    changed();
    return c.body(null, 204);
  });

  app.put("/:id/grants", async (c) => {
    const body = await parseJson(c, DecideAppGrantBody);
    if (body.state === "allowed" && !hostCanGive(host(), body.permission)) return unavailable(c, body.permission);
    const decided = await apps.decide(c.req.param("id"), body.permission, body.state);
    if (!decided.ok) return c.json({ error: decided.reason }, decided.reason === "not_found" ? 404 : 400);
    changed();
    if (body.permission === "always_on_top" && body.state === "denied") {
      events.emit({ type: "app.always_on_top", appId: decided.app.id, on: false });
    }
    if (body.permission === "menu_bar" && body.state === "denied") {
      events.emit({ type: "app.menu_bar", appId: decided.app.id, title: null });
    }
    return c.json({ app: decided.app });
  });

  app.get("/:id/preview-url", async (c) => {
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    const query = AppPreviewQuery.safeParse(c.req.query());
    const { expires, signature } = signer.sign(loaded.app.id, loaded.app.version);
    const params = new URLSearchParams({
      exp: String(expires),
      sig: signature,
      theme: query.success ? query.data.theme : "light",
    });
    return c.json({ url: `/api/app-preview/${loaded.app.id}/${loaded.app.version}?${params.toString()}` });
  });

  app.get("/:id/data/:key", async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    const value = await data.read(loaded.app.artifactId, params.data.key);
    if (value === undefined) return c.json({ error: "not_found" }, 404);
    return c.json({ value });
  });

  app.put("/:id/data/:key", async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const body = await parseJson(c, ArtifactDataEntry);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    const written = await data.write(loaded.app.artifactId, params.data.key, body.value);
    if (!written.ok) return c.json({ error: written.reason }, 413);
    return c.body(null, 204);
  });

  app.delete("/:id/data/:key", async (c) => {
    const params = DataParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "invalid_key" }, 400);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    await data.remove(loaded.app.artifactId, params.data.key);
    return c.body(null, 204);
  });

  app.post("/:id/notify", async (c) => {
    const body = await parseJson(c, AppNotifyBody);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    if (!isAllowed(loaded.app, "notifications")) return forbidden(c, "notifications");
    events.emit({ type: "app.notify", appId: loaded.app.id, title: body.title, body: body.body });
    return c.body(null, 204);
  });

  app.post("/:id/menu-bar", async (c) => {
    const body = await parseJson(c, AppMenuBarBody);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    if (!hostCanGive(host(), "menu_bar")) return unavailable(c, "menu_bar");
    if (!isAllowed(loaded.app, "menu_bar")) return forbidden(c, "menu_bar");
    events.emit({ type: "app.menu_bar", appId: loaded.app.id, title: body.title });
    return c.body(null, 204);
  });

  app.put("/:id/shortcut", async (c) => {
    const body = await parseJson(c, AppShortcutBody);
    if (body.accelerator !== null && !hostCanGive(host(), "global_shortcut")) {
      return unavailable(c, "global_shortcut");
    }
    const result = await apps.setShortcut(c.req.param("id"), body.accelerator);
    if (result.ok) {
      changed();
      return c.json({ app: result.app });
    }
    if (result.reason === "not_found") return c.json({ error: result.reason }, 404);
    if (result.reason === "not_allowed") return forbidden(c, "global_shortcut");
    return c.json({ error: result.reason }, 409);
  });

  app.post("/:id/always-on-top", async (c) => {
    const body = await parseJson(c, AppAlwaysOnTopBody);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    if (body.on && !hostCanGive(host(), "always_on_top")) return unavailable(c, "always_on_top");
    if (body.on && !isAllowed(loaded.app, "always_on_top")) return forbidden(c, "always_on_top");
    events.emit({ type: "app.always_on_top", appId: loaded.app.id, on: body.on });
    return c.body(null, 204);
  });

  app.post("/:id/connector-call", async (c) => {
    const body = await parseJson(c, AppConnectorCallBody);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    return c.json(await connectorCalls.call(loaded.app, body));
  });

  app.post("/:id/approvals/:approvalId/withdraw", async (c) => {
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    return c.json({ withdrawn: connectorCalls.withdraw(loaded.app, c.req.param("approvalId")) });
  });

  app.get("/:id/connector-rules", async (c) => {
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    return c.json({ rules: await connectorCalls.rules(loaded.app) });
  });

  app.delete("/:id/connector-rules/:connectorId/:tool", async (c) => {
    const params = RuleParams.safeParse(c.req.param());
    if (!params.success) return c.json({ error: "not_found" }, 404);
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    const removed = await apps.removeConnectorRule(
      loaded.app.id,
      loaded.app.version,
      params.data.connectorId,
      params.data.tool,
    );
    if (!removed) return c.json({ error: "not_found" }, 404);
    return c.body(null, 204);
  });

  app.post("/:id/open", async (c) => {
    const loaded = await loadApp(c, apps);
    if (loaded instanceof Response) return loaded;
    events.emit({ type: "app.open", appId: loaded.app.id });
    return c.body(null, 204);
  });

  return app;
}

export function appPreviewRoutes(options: { apps: AppRepository; signer: PreviewSigner }): Hono {
  const { apps, signer } = options;
  const app = new Hono();

  app.get("/:id/:version", async (c) => {
    const params = PreviewParams.safeParse(c.req.param());
    const query = PreviewQuery.safeParse(c.req.query());
    if (!params.success || !query.success) return c.text("Not found", 404);
    if (!signer.verify(params.data.id, params.data.version, query.data.exp, query.data.sig)) {
      return c.text("This app link expired. Open the app again.", 403);
    }
    const loaded = await apps.get(params.data.id);
    if (!loaded) return c.text("Not found", 404);
    if (loaded.app.version !== params.data.version) return c.text("This app was updated. Open it again.", 409);
    const html = previewDocument({
      kind: loaded.artifact.kind,
      title: loaded.app.name,
      content: loaded.content,
      language: loaded.artifact.language,
      theme: query.data.theme,
      mode: "preview",
      bootScript: appBridgeScript(),
    });
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": previewSecurityPolicy(loaded.artifact.kind, "preview"),
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
      },
    });
  });

  return app;
}
