import { randomBytes } from "node:crypto";
import type { Sql } from "@polen/service";

export const slackLeaseSeconds = 30;

export class SlackListenerLease {
  private readonly sql: Sql;
  readonly holder: string;

  constructor(sql: Sql, holder: string = randomBytes(12).toString("base64url")) {
    this.sql = sql;
    this.holder = holder;
  }

  async hold(): Promise<boolean> {
    const result = await this.sql.query(
      `INSERT INTO org_slack_listener (id, holder, expires_at)
       VALUES (1, $1, now() + make_interval(secs => $2))
       ON CONFLICT (id) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE org_slack_listener.holder = EXCLUDED.holder OR org_slack_listener.expires_at < now()
       RETURNING holder`,
      [this.holder, slackLeaseSeconds],
    );
    return result.rows.length > 0;
  }

  async release(): Promise<void> {
    await this.sql.query("DELETE FROM org_slack_listener WHERE holder = $1", [this.holder]);
  }
}
