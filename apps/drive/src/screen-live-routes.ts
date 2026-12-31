import { Hono, type Context } from "hono";
import type { z } from "zod";
import { DriveId, ScreensLiveLeave, ScreensLiveQuery, ScreensLiveState } from "@polen/shared";
import type { DriveEnv } from "./auth.ts";
import { DriveFailure } from "./items.ts";
import type { ScreensLive } from "./screen-live.ts";

function itemOf(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

async function bodyOf<T>(c: Context<DriveEnv>, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

export function screenLiveRoutes(live: ScreensLive): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/screens-files/:id/live", async (c) => {
    const query = ScreensLiveQuery.safeParse({ after: c.req.query("after"), wait: c.req.query("wait") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    const read = await live.read(
      c.get("caller"),
      itemOf(c),
      query.data.after,
      query.data.wait === "1",
      c.req.raw.signal,
    );
    return c.json(read, 200, { "cache-control": "no-store" });
  });

  routes.post("/screens-files/:id/live", async (c) => {
    await live.write(c.get("caller"), itemOf(c), await bodyOf(c, ScreensLiveState));
    return c.json({ ok: true });
  });

  routes.post("/screens-files/:id/live/leave", async (c) => {
    const input = await bodyOf(c, ScreensLiveLeave);
    await live.leave(c.get("caller"), itemOf(c), input.client);
    return c.json({ ok: true });
  });

  return routes;
}
