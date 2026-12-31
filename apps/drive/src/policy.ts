import { z } from "zod";
import type { Sql } from "@polen/service";
import { DrivePolicy, defaultDrivePolicy } from "@polen/shared";

const PolicyRow = z.object({ policy: z.unknown() });

export async function readPolicy(sql: Sql): Promise<DrivePolicy> {
  const found = await sql.query("SELECT policy FROM drive_policy WHERE id = 1");
  if (!found.rows[0]) return defaultDrivePolicy;
  const stored = DrivePolicy.safeParse(PolicyRow.parse(found.rows[0]).policy);
  return stored.success ? stored.data : defaultDrivePolicy;
}
