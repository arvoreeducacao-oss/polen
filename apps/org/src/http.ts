import type { Context } from "hono";
import type { z } from "zod";
import { OrgId } from "@polen/shared";
import { OrgFailure } from "./directory.ts";

export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new OrgFailure("invalid", 400);
  return parsed.data;
}

export function query<T extends z.ZodType>(c: Context, schema: T): z.infer<T> {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) throw new OrgFailure("invalid", 400);
  return parsed.data;
}

export function idParam(c: Context): string {
  const parsed = OrgId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new OrgFailure("not_found", 404);
  return parsed.data;
}
