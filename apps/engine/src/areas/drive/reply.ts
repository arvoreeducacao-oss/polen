import type { Context } from "hono";
import type { DriveResult } from "./client.ts";

export const passThrough = new Set([400, 403, 404, 409, 413]);
const lostDevice = new Set(["device_revoked", "signed_out"]);

export function failed(c: Context, failure: { status: number; error: string }) {
  if (failure.error === "unreachable") return c.json({ error: failure.error }, 503);
  if (lostDevice.has(failure.error)) return c.json({ error: failure.error }, 403);
  const status = passThrough.has(failure.status) ? (failure.status as 400 | 403 | 404 | 409 | 413) : 502;
  return c.json({ error: failure.error }, status);
}

export function reply<T>(c: Context, result: DriveResult<T>, okStatus: 200 | 201 = 200) {
  if (result.ok) return c.json(result.data as object, okStatus);
  return failed(c, result);
}
