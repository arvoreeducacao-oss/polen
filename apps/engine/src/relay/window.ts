import { Hono } from "hono";
import type { RelayClient } from "./client.ts";

export const unreachablePath = "/unreachable";

const Shell = /^[a-z-]{1,40}$/;

export function windowRoutes(relay: RelayClient): Hono {
  const app = new Hono();
  app.get("/open", async (c) => {
    const shell = c.req.query("shell");
    const next = shell && Shell.test(shell) ? `/?shell=${shell}` : "/";
    const ticket = await relay.windowTicket(next);
    c.header("cache-control", "no-store");
    if (ticket.outcome === "ticket") return c.redirect(ticket.url, 302);
    const back = shell && Shell.test(shell) ? `?shell=${shell}` : "";
    return c.redirect(ticket.outcome === "unreachable" ? `${unreachablePath}${back}` : `/${back}`, 302);
  });
  return app;
}
