import { Hono } from "hono";
import { CompanyServerMoveBody, CompanySignInBody, type CompanyAccount, type CompanyServerMove } from "@polen/shared";
import { parseJson } from "../http/validation.ts";
import { browserLinkCallbackPath, type RelayClient } from "./client.ts";

export function companyAccountRoutes(
  client: RelayClient,
  options: { baseUrl: () => string; defaultServer: string | null },
): Hono {
  const app = new Hono();
  const account = () => client.companyAccount(options.defaultServer);
  app.get("/", (c) => c.json(account()));
  app.post("/sign-in", async (c) => {
    const body = await parseJson(c, CompanySignInBody);
    const server = body.server ?? options.defaultServer;
    if (!server) return c.json({ error: "invalid" }, 400);
    client.startBrowserLink({ serverUrl: server }, `${options.baseUrl()}${browserLinkCallbackPath}`);
    return c.json(account());
  });
  app.delete("/sign-in", (c) => {
    client.cancelBrowserLink();
    return c.json(account());
  });
  app.put("/server", async (c) => {
    const body = await parseJson(c, CompanyServerMoveBody);
    const outcome = await client.moveServer(body.server);
    const moved: CompanyServerMove = { outcome, account: account() };
    return c.json(moved);
  });
  app.delete("/", async (c) => {
    await client.unlink();
    return c.json(account());
  });
  return app;
}

export function serverCompanyAccountRoutes(publicOrigin: string): Hono {
  const app = new Hono();
  const linked: CompanyAccount = { status: "linked", server: publicOrigin, defaultServer: null, linking: null };
  app.get("/", (c) => c.json(linked));
  app.all("*", (c) => c.json({ error: "not_found" }, 404));
  return app;
}
