import type { Database } from "@polen/service";
import { openMigratedDatabase } from "@polen/service/testing";
import { migrate } from "./db.ts";

export function openTestDatabase(): Promise<Database> {
  return openMigratedDatabase("drive", migrate);
}
