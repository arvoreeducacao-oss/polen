import type { Context } from "hono";
import { DriveId, personDrawingOptions } from "@polen/shared";

export const personDrawingRoute = "/people/:person/drawing";

let painter: Promise<(seed: string) => string> | null = null;

function loadPainter(): Promise<(seed: string) => string> {
  painter ??= Promise.all([import("@dicebear/core"), import("@dicebear/notionists")]).then(
    ([core, style]) =>
      (seed: string) =>
        core.createAvatar(style, { seed, ...personDrawingOptions }).toString(),
  );
  return painter;
}

export function personPicture(person: { id: string; picture?: string | null }): string | null {
  if (person.picture) return person.picture;
  return DriveId.safeParse(person.id).success ? `/api/drive/people/${person.id}/drawing` : null;
}

export async function personDrawing(c: Context): Promise<Response> {
  const person = DriveId.safeParse(c.req.param("person"));
  if (!person.success) return c.text("Not found", 404);
  const svg = (await loadPainter())(person.data);
  return c.body(svg, 200, {
    "content-type": "image/svg+xml",
    "cache-control": "private, max-age=86400",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
  });
}
