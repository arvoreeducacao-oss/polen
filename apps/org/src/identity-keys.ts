import { Hono } from "hono";
import { identityWellKnownPath, type IdentityIssuer } from "./identity.ts";

const keysCacheSeconds = 300;

export function identityKeysRoutes(identity: IdentityIssuer | null): Hono {
  const app = new Hono();
  app.get(`${identityWellKnownPath}/jwks.json`, (c) => {
    if (!identity) return c.json({ error: "unavailable" }, 503);
    c.header("cache-control", `public, max-age=${keysCacheSeconds}`);
    return c.json(identity.jwks());
  });
  app.get(`${identityWellKnownPath}/openid-configuration`, (c) => {
    if (!identity) return c.json({ error: "unavailable" }, 503);
    c.header("cache-control", `public, max-age=${keysCacheSeconds}`);
    return c.json(identity.discovery());
  });
  return app;
}

export function createIdentityKeysApp(identity: IdentityIssuer | null): Hono {
  const app = new Hono();
  app.get("/org/health", (c) => c.json({ ok: true }));
  app.route("/", identityKeysRoutes(identity));
  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((_error, c) => c.json({ error: "invalid" }, 500));
  return app;
}
