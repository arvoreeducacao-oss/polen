import { z } from "zod";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import {
  maxNotificationRecipients,
  notificationsPath,
  type DrivePrincipal,
  type ServiceNotification,
} from "@polen/shared";

export type DriveNotifier = { send: (event: ServiceNotification) => void };

export const silentNotifier: DriveNotifier = { send: () => undefined };

export class OrgNotifications implements DriveNotifier {
  private readonly orgUrl: string;
  private readonly orgKey: Buffer;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly log: (line: string) => void;
  private readonly pending = new Set<Promise<void>>();

  constructor(options: {
    orgUrl: string;
    orgKey: Buffer;
    fetch?: typeof fetch;
    timeoutMs?: number;
    log?: (line: string) => void;
  }) {
    this.orgUrl = new URL(options.orgUrl).origin;
    this.orgKey = options.orgKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.log = options.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  send(event: ServiceNotification): void {
    const sent = this.post(event).finally(() => this.pending.delete(sent));
    this.pending.add(sent);
  }

  async settled(): Promise<void> {
    await Promise.all([...this.pending]);
  }

  private async post(event: ServiceNotification): Promise<void> {
    const body = JSON.stringify(event);
    try {
      const response = await this.fetchImpl(`${this.orgUrl}${notificationsPath}`, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          ...deviceHeaders(
            signDeviceCall({
              key: this.orgKey,
              device: { kind: "service", name: "drive" },
              method: "POST",
              target: notificationsPath,
              body,
            }),
          ),
        },
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) this.log(`polen-drive: the organization service refused a notification (${response.status})`);
    } catch {
      this.log("polen-drive: the organization service did not take a notification");
    }
  }
}

const EmailRow = z.object({ email: z.string() });

export async function principalEmails(sql: Sql, principal: DrivePrincipal): Promise<string[]> {
  if (principal.kind === "company") return [];
  const result =
    principal.kind === "person"
      ? await sql.query("SELECT email FROM people WHERE id = $1 AND active AND NOT is_agent", [principal.id])
      : await sql.query(
          `SELECT p.email FROM group_members m JOIN people p ON p.id = m.person_id
           WHERE m.group_id = $1 AND p.active AND NOT p.is_agent ORDER BY p.email`,
          [principal.id],
        );
  return result.rows.map((raw) => EmailRow.parse(raw).email);
}

export function inBatches<T>(values: readonly T[], size = maxNotificationRecipients): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < values.length; start += size) batches.push(values.slice(start, start + size));
  return batches;
}
