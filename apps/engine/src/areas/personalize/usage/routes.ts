import { Hono } from "hono";
import { z } from "zod";
import { UpdateAiJobsBody, UpdateSpendLimitsBody } from "@polen/shared";
import { parseJson } from "../../../http/validation.ts";
import { isTimeZone, type UsageService } from "./service.ts";

const ReportQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  tz: z.string().min(1).max(64).refine(isTimeZone),
});

export function usageRoutes(service: UsageService): Hono {
  const app = new Hono();

  app.get("/report", async (c) => {
    const query = ReportQuery.safeParse({ month: c.req.query("month"), tz: c.req.query("tz") });
    if (!query.success) return c.json({ error: "invalid_query" }, 400);
    return c.json({ report: await service.report(query.data.month, query.data.tz) });
  });

  app.get("/limits", async (c) => c.json({ limits: await service.limits() }));

  app.put("/limits", async (c) => {
    const body = await parseJson(c, UpdateSpendLimitsBody);
    return c.json({ limits: await service.updateLimits(body) });
  });

  app.get("/jobs", async (c) => c.json({ jobs: await service.jobs() }));

  app.put("/jobs", async (c) => {
    const body = await parseJson(c, UpdateAiJobsBody);
    return c.json({ jobs: await service.setJob(body.job, body.model) });
  });

  return app;
}
