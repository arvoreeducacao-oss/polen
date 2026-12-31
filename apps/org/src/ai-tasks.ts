import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  CompanyTaskModels,
  companyModelKind,
  taskKinds,
  type CompanyTaskModel,
  type MyCompany,
  type TaskKind,
} from "@polen/shared";
import { listConnections } from "./connections.ts";
import { OrgFailure } from "./directory.ts";

const StoredTask = z.object({ kind: z.string(), connection_id: z.string(), model_id: z.string() });

export async function readAiTasks(sql: Sql): Promise<CompanyTaskModels> {
  const result = await sql.query("SELECT kind, connection_id, model_id FROM org_ai_tasks");
  const stored: Record<string, CompanyTaskModel> = {};
  for (const row of result.rows) {
    const parsed = StoredTask.parse(row);
    stored[parsed.kind] = { connectionId: parsed.connection_id, modelId: parsed.model_id };
  }
  return CompanyTaskModels.parse(stored);
}

export async function setAiTask(
  sql: Sql,
  kind: TaskKind,
  model: CompanyTaskModel | null,
): Promise<{ before: CompanyTaskModel | null; after: CompanyTaskModel | null }> {
  const before = (await readAiTasks(sql))[kind] ?? null;
  if (!model) {
    await sql.query("DELETE FROM org_ai_tasks WHERE kind = $1", [kind]);
    return { before, after: null };
  }
  const connection = (await listConnections(sql)).find((item) => item.id === model.connectionId);
  const offered = connection?.models.find((item) => item.id === model.modelId);
  if (!offered || companyModelKind(offered) !== "chat") throw new OrgFailure("invalid", 400);
  await sql.query(
    `INSERT INTO org_ai_tasks (kind, connection_id, model_id, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (kind) DO UPDATE SET connection_id = EXCLUDED.connection_id, model_id = EXCLUDED.model_id,
       updated_at = now()`,
    [kind, model.connectionId, model.modelId],
  );
  return { before, after: model };
}

export function usableAiTasks(tasks: CompanyTaskModels, connections: MyCompany["connections"]): CompanyTaskModels {
  const usable: CompanyTaskModels = {};
  for (const kind of taskKinds) {
    const choice = tasks[kind];
    if (!choice) continue;
    const connection = connections.find((item) => item.id === choice.connectionId);
    if (connection?.models.some((model) => model.id === choice.modelId)) usable[kind] = choice;
  }
  return usable;
}

export function describeAiTask(model: CompanyTaskModel | null): string {
  return model ? `${model.connectionId}/${model.modelId}` : "automatic";
}
