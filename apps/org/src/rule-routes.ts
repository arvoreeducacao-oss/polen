import { Hono } from "hono";
import type { Sql } from "@polen/service";
import {
  PutCompanyAiTaskBody,
  PutCompanySpendLimitBody,
  TaskKind,
  UpdateCompanyModelRuleBody,
  type CompanyAudience,
  type CompanyModelPrice,
} from "@polen/shared";
import { describeAiTask, readAiTasks, setAiTask } from "./ai-tasks.ts";
import { recordEvent } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import { OrgFailure } from "./directory.ts";
import { body, idParam } from "./http.ts";
import { modelRules, putSpendLimit, removePersonLimit, setModelRule, spendLimits } from "./rules.ts";

function describeAudience(audience: CompanyAudience): string {
  if (audience.everyone) return "everyone";
  return audience.groupIds.length === 0 ? "nobody" : `${audience.groupIds.length} groups`;
}

function describePrice(price: CompanyModelPrice | null): string {
  return price ? `${price.inputMicrosPerMillion}/${price.outputMicrosPerMillion}` : "none";
}

function micros(value: number | null): string {
  return value === null ? "none" : String(value);
}

export function ruleRoutes(sql: Sql): Hono<OrgEnv> {
  const app = new Hono<OrgEnv>();

  app.get("/models", async (c) => c.json(await modelRules(sql)));

  app.put("/models/:key", async (c) => {
    const key = c.req.param("key");
    if (key.length > 300) throw new OrgFailure("not_found", 404);
    const change = await body(c, UpdateCompanyModelRuleBody);
    const { rule, previous } = await setModelRule(sql, key, change);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "models_changed",
      object: { kind: rule.kind, id: rule.key, label: rule.label },
      detail: {
        from: describeAudience(previous.audience),
        to: describeAudience(rule.audience),
        price: describePrice(rule.price),
      },
    });
    return c.json(rule);
  });

  app.get("/ai-tasks", async (c) => c.json({ tasks: await readAiTasks(sql) }));

  app.put("/ai-tasks/:kind", async (c) => {
    const kind = TaskKind.safeParse(c.req.param("kind"));
    if (!kind.success) throw new OrgFailure("not_found", 404);
    const input = await body(c, PutCompanyAiTaskBody);
    const { before, after } = await setAiTask(sql, kind.data, input.model);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "ai_tasks_changed",
      object: { kind: "ai_task", id: kind.data, label: kind.data },
      detail: { from: describeAiTask(before), to: describeAiTask(after) },
    });
    return c.json({ tasks: await readAiTasks(sql) });
  });

  app.get("/limits", async (c) => c.json(await spendLimits(sql)));

  app.put("/limits", async (c) => {
    const input = await body(c, PutCompanySpendLimitBody);
    const limit = await putSpendLimit(sql, input);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "limits_changed",
      object: {
        kind: input.subject.kind,
        id: input.subject.kind === "default" ? null : input.subject.id,
        label: limit.name ?? "default",
      },
      detail: { perPerson: micros(input.perPersonMicros), total: micros(input.totalMicros) },
    });
    return c.json(limit);
  });

  app.delete("/limits/people/:id", async (c) => {
    const personId = idParam(c);
    if (!(await removePersonLimit(sql, personId))) throw new OrgFailure("not_found", 404);
    await recordEvent(sql, auditSource(c.get("caller")), {
      action: "limits_changed",
      object: { kind: "person", id: personId, label: personId },
      detail: { perPerson: "removed" },
    });
    return c.body(null, 204);
  });

  return app;
}
