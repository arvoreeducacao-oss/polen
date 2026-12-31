import { Hono } from "hono";
import { PutCompanySlackAppBody, type CompanySlackApp } from "@polen/shared";
import { recordEvent, type AuditFact } from "./audit.ts";
import { auditSource, type OrgEnv } from "./auth.ts";
import { body } from "./http.ts";
import { readSlackAppStatus, removeSlackApp, saveSlackApp, type SlackAppDeps } from "./slack-app.ts";

function slackFact(
  action: "slack_app_configured" | "slack_app_removed",
  app: CompanySlackApp,
  detail: AuditFact["detail"],
): AuditFact {
  return {
    action,
    object: { kind: "slack_app", id: app.teamId, label: app.teamName ?? "Slack" },
    ...(detail ? { detail } : {}),
  };
}

export function slackAppRoutes(deps: SlackAppDeps): Hono<OrgEnv> {
  const app = new Hono<OrgEnv>();

  app.get("/", async (c) => c.json(await readSlackAppStatus(deps.sql)));

  app.put("/", async (c) => {
    const tokens = await body(c, PutCompanySlackAppBody);
    const caller = c.get("caller");
    const { before, after } = await saveSlackApp(deps, tokens, caller.personId);
    await recordEvent(
      deps.sql,
      auditSource(caller),
      slackFact("slack_app_configured", after, {
        team: after.teamId ?? "",
        bot: after.botName ?? "",
        replaced: before.configured,
        ...(before.configured && before.teamId !== after.teamId ? { from: before.teamId ?? "" } : {}),
      }),
    );
    return c.json(after);
  });

  app.delete("/", async (c) => {
    const removed = await removeSlackApp(deps.sql);
    await recordEvent(
      deps.sql,
      auditSource(c.get("caller")),
      slackFact("slack_app_removed", removed, { team: removed.teamId ?? "" }),
    );
    return c.body(null, 204);
  });

  return app;
}
