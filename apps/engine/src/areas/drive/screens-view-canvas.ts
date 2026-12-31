import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  CreatedPage,
  DeletedPage,
  DriveId,
  ScreenBoard,
  ScreenBoardChange,
  ScreenBoardSame,
  ScreenGuide,
  ScreenKey,
  ScreenPageList,
  maxScreenBoardOps,
  maxScreenGuideChars,
  maxScreenPageNameLength,
  maxScreenPages,
  type ScreenPage,
} from "@polen/shared";
import type { DriveClient } from "./client.ts";
import { failed } from "./reply.ts";
import { imageTypeOf } from "./screens-view.ts";

const PageBody = z.object({
  name: z.string().trim().min(1).max(maxScreenPageNameLength),
  kind: z.enum(["screens", "board"]).optional(),
});
const PageChange = z
  .object({
    name: z.string().trim().min(1).max(maxScreenPageNameLength).optional(),
    index: z.number().int().min(0).max(maxScreenPages).optional(),
  })
  .refine((body) => body.name !== undefined || body.index !== undefined);
const SectionPage = z.object({ page: ScreenKey });
const BoardOps = z.object({ ops: z.array(z.record(z.string(), z.unknown())).min(1).max(maxScreenBoardOps) });
const GuideText = z.object({ text: z.string().max(maxScreenGuideChars * 2) });
const Since = z.coerce.number().int().nonnegative();
const BoardAnswer = z.union([ScreenBoardSame, ScreenBoard]);
const BoardImage = /^[a-f0-9]{32}\.(png|jpg|webp|gif)$/;
const maxBoardImageBytes = 8_000_000;

type ViewerPage = { id: string; name: string; kind?: "board"; sections: string[] };

function viewerPage(page: ScreenPage): ViewerPage {
  return {
    id: page.key,
    name: page.name,
    ...(page.kind === "board" ? { kind: "board" as const } : {}),
    sections: page.sections,
  };
}

async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

function refuse(c: Context, error: string, status: 400 | 404 = 400) {
  return c.json({ error }, status);
}

export function screensCanvasViewRoutes(drive: () => DriveClient): Hono {
  const app = new Hono();

  const target = (c: Context, name?: "page" | "section") => {
    const file = DriveId.safeParse(c.req.param("file"));
    if (!file.success) return null;
    if (!name) return { file: file.data, key: "" };
    const key = ScreenKey.safeParse(c.req.param(name));
    return key.success ? { file: file.data, key: key.data } : null;
  };
  const files = (file: string) => `/screens-files/${file}`;

  app.post("/:file/api/pages", async (c) => {
    const at = target(c);
    if (!at) return refuse(c, "not_found", 404);
    const input = await bodyOf(c, PageBody);
    if (!input) return refuse(c, "invalid");
    const made = await drive().request("POST", `${files(at.file)}/pages`, CreatedPage, {
      name: input.name,
      ...(input.kind ? { kind: input.kind } : {}),
    });
    if (!made.ok) return failed(c, made);
    const { sections: _sections, ...page } = viewerPage(made.data.page);
    return c.json({ ...page, pages: made.data.pages.map(viewerPage) }, 201);
  });

  app.post("/:file/api/pages/:page/delete", async (c) => {
    const at = target(c, "page");
    if (!at) return refuse(c, "not_found", 404);
    const gone = await drive().request("DELETE", `${files(at.file)}/pages/${at.key}`, DeletedPage);
    if (!gone.ok) return failed(c, gone);
    return c.json({ pages: gone.data.pages.map(viewerPage), movedTo: gone.data.movedTo });
  });

  app.post("/:file/api/pages/:page", async (c) => {
    const at = target(c, "page");
    if (!at) return refuse(c, "not_found", 404);
    const input = await bodyOf(c, PageChange);
    if (!input) return refuse(c, "invalid");
    const changed = await drive().request("PATCH", `${files(at.file)}/pages/${at.key}`, ScreenPageList, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.index !== undefined ? { index: input.index } : {}),
    });
    if (!changed.ok) return failed(c, changed);
    return c.json({ pages: changed.data.pages.map(viewerPage) });
  });

  app.post("/:file/api/sections/:section/page", async (c) => {
    const at = target(c, "section");
    if (!at) return refuse(c, "not_found", 404);
    const input = await bodyOf(c, SectionPage);
    if (!input) return refuse(c, "invalid");
    const moved = await drive().request("PUT", `${files(at.file)}/sections/${at.key}/page`, ScreenPageList, {
      page: input.page,
    });
    if (!moved.ok) return failed(c, moved);
    return c.json({ pages: moved.data.pages.map(viewerPage) });
  });

  app.get("/:file/api/boards/:page", async (c) => {
    const at = target(c, "page");
    if (!at) return refuse(c, "not_found", 404);
    const since = Since.safeParse(c.req.query("since"));
    const board = await drive().request(
      "GET",
      `${files(at.file)}/boards/${at.key}${since.success ? `?since=${since.data}` : ""}`,
      BoardAnswer,
    );
    return board.ok ? c.json(board.data) : failed(c, board);
  });

  app.get("/:file/api/boards/:page/images/:image", async (c) => {
    const at = target(c, "page");
    const image = c.req.param("image");
    if (!at || !BoardImage.test(image)) return refuse(c, "not_found", 404);
    const found = await drive().bytes(`${files(at.file)}/boards/${at.key}/images/${image}`, maxBoardImageBytes);
    if (!found.ok) return failed(c, found);
    const type = imageTypeOf(found.data.bytes);
    if (!type) return refuse(c, "not_found", 404);
    return new Response(new Uint8Array(found.data.bytes), {
      headers: {
        "content-type": type,
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  });

  app.post("/:file/api/boards/:page/preview", (c) => {
    const at = target(c, "page");
    if (!at) return refuse(c, "not_found", 404);
    return c.body(null, 204);
  });

  app.post("/:file/api/boards/:page", async (c) => {
    const at = target(c, "page");
    if (!at) return refuse(c, "not_found", 404);
    const input = await bodyOf(c, BoardOps);
    if (!input) return refuse(c, "invalid");
    const saved = await drive().request("POST", `${files(at.file)}/boards/${at.key}`, ScreenBoardChange, {
      ops: input.ops,
    });
    if (!saved.ok) return failed(c, saved);
    return c.json({ page: saved.data.page, rev: saved.data.rev, count: saved.data.ops.length });
  });

  app.get("/:file/api/ai/guide", async (c) => {
    const at = target(c);
    if (!at) return refuse(c, "not_found", 404);
    const guide = await drive().request("GET", `${files(at.file)}/guide`, ScreenGuide);
    if (!guide.ok) return failed(c, guide);
    const { text, updatedBy, updatedAt, changes, lessons } = guide.data;
    return c.json({ text, updatedBy, updatedAt, changes, lessons });
  });

  app.put("/:file/api/ai/guide", async (c) => {
    const at = target(c);
    if (!at) return refuse(c, "not_found", 404);
    const input = await bodyOf(c, GuideText);
    if (!input) return refuse(c, "send the guide text");
    const guide = await drive().request("PUT", `${files(at.file)}/guide`, ScreenGuide, {
      text: input.text,
      change: "edited by hand",
    });
    if (!guide.ok) return failed(c, guide);
    const { text, updatedBy, updatedAt, changes } = guide.data;
    return c.json({ text, updatedBy, updatedAt, changes });
  });

  return app;
}
