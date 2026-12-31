import { Hono, type Context } from "hono";
import { compress } from "hono/compress";
import { etag } from "hono/etag";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  DriveComment,
  DriveId,
  DriveMe,
  PersonPicture,
  ScreenDetail,
  ScreenKey,
  ScreenPartDetail,
  ScreenPartList,
  ScreenProposalList,
  ScreenSticky,
  maxScreenPartChars,
  maxScreenStickyChars,
  maxDriveCommentImageBytes,
  maxScreenHtmlBlobBytes,
  maxDriveCommentImages,
  screenMentionHandles,
  screenPersonHandle,
  screenStickyColors,
  type DriveCommentImageRef,
  type DriveCommentImageType,
} from "@polen/shared";
import type { DriveClient, DriveResult } from "./client.ts";
import { screenbookHost } from "./screens-viewer-host.ts";
import { personPicture } from "./person-drawing.ts";
import { failed } from "./reply.ts";

export const screensViewPath = "/screens-view";

const maxShotBytes = 25 * 1024 * 1024;
const maxSourceBytes = maxScreenHtmlBlobBytes;

const Passed = z.record(z.string(), z.unknown());
const Composed = z.object({ html: z.string() });
const ViewerPeople = z.object({
  people: z.array(
    z.object({ id: DriveId, login: z.string(), name: z.string(), avatar: PersonPicture.nullable().catch(null) }),
  ),
});
const CommentsAnswer = z.object({ comments: z.array(z.object({ id: z.string() }).passthrough()) });
const Deleted = z.object({ deleted: z.literal(true) });
const CommentId = z.object({ id: DriveId });
const UsageRow = z.object({
  screen: z.string(),
  number: z.number(),
  name: z.string(),
  version: z.number(),
  official: z.boolean(),
  follows: z.boolean(),
  shown: z.number(),
  latest: z.number(),
  outdated: z.boolean(),
});
const PartUsageAnswer = z.object({
  parts: z.record(
    z.string(),
    z.object({
      usage: z.array(UsageRow),
      screens: z.number(),
      following: z.number(),
      official: z.number(),
      outdated: z.number(),
    }),
  ),
});
const LinkBody = z.object({ dryRun: z.boolean().optional() });
const LinkedAnswer = z.object({ part: z.string(), dryRun: z.boolean(), screens: z.number() }).passthrough();
const Focus = z.object({ fileId: DriveId, proposal: z.object({ key: ScreenKey }).nullable() });

const OverviewVersion = z.object({
  v: z.number().int(),
  proposal: z.string().nullable(),
  width: z.number(),
  height: z.number(),
});
const OverviewScreen = z.object({
  id: z.string(),
  name: z.string(),
  section: z.string(),
  versions: z.array(OverviewVersion),
});
const OverviewNote = z.object({ id: z.string(), item: z.string(), screen: z.string() });
const Overview = z.object({ screens: z.array(OverviewScreen), notes: z.array(OverviewNote) });
type Overview = z.infer<typeof Overview>;

const Asset = /^v(\d{1,6})\.(html|source|export\.html|png|thumb\.webp)$/;

function isWebp(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength > 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  );
}
const PartAsset = /^v(\d{1,6})\.html$/;

const CommentBody = z.object({
  screen: ScreenKey,
  version: z.coerce.number().int().positive(),
  text: z.string().trim().max(4_000),
  el: z.string().min(1).max(120).nullable().optional(),
  els: z.array(z.string().min(1).max(120)).max(20).nullable().optional(),
  point: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .nullable()
    .optional(),
  replyTo: DriveId.nullable().optional(),
  images: z
    .array(z.string().regex(/^[A-Za-z0-9+/]+=*$/))
    .max(maxDriveCommentImages)
    .optional(),
});
const EditCommentText = z.object({ text: z.string().trim().min(1).max(4_000) });
const AttachmentFile = /^([A-Za-z0-9_-]+)-([0-3])\.(png|jpg|webp|gif)$/;

const imageSignatures: { type: DriveCommentImageType; test: (bytes: Uint8Array) => boolean }[] = [
  {
    type: "image/png",
    test: (bytes) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte),
  },
  { type: "image/jpeg", test: (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  {
    type: "image/webp",
    test: (bytes) =>
      String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP",
  },
  { type: "image/gif", test: (bytes) => String.fromCharCode(...bytes.subarray(0, 4)) === "GIF8" },
];

export function imageTypeOf(bytes: Uint8Array): DriveCommentImageType | null {
  if (bytes.byteLength < 12) return null;
  return imageSignatures.find((signature) => signature.test(bytes))?.type ?? null;
}
const ResolveBody = z.object({ reopen: z.boolean().optional() });
const ApproveBody = z.object({ screen: ScreenKey.optional() });
const ArchiveBody = z.object({ reason: z.string().trim().max(280).optional() });
const EditBody = z.object({
  version: z.coerce.number().int().positive(),
  html: z.string().min(1).max(maxScreenHtmlBlobBytes),
});
const inlineHtmlChars = 800_000;
const VersionBody = z.object({ version: z.coerce.number().int().positive() });
const StickyBody = z.object({
  text: z.string().trim().max(maxScreenStickyChars).optional(),
  color: z.enum(screenStickyColors).optional(),
  section: z.string().nullable().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

const sandboxed = (extra: Record<string, string> = {}) => ({
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "sandbox allow-scripts",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
  ...extra,
});

export async function withScreenBridges(html: string): Promise<string> {
  return (await screenbookHost()).withBridges(html);
}

async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

function refuse(c: Context, error: string, status: 400 | 404 = 400) {
  return c.json({ error }, status);
}

export function screensViewRoutes(drive: () => DriveClient): Hono {
  const app = new Hono();

  const fileOf = (c: Context): string | null => {
    const parsed = DriveId.safeParse(c.req.param("file"));
    return parsed.success ? parsed.data : null;
  };
  const files = (file: string) => `/screens-files/${file}`;

  async function htmlPayload(
    html: string,
  ): Promise<DriveResult<{ html: string } | { htmlBlob: { sha256: string; size: number } }>> {
    if (html.length <= inlineHtmlChars) return { ok: true, data: { html } };
    const bytes = new TextEncoder().encode(html);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const sent = await drive().upload(sha256, bytes);
    return sent.ok ? { ok: true, data: { htmlBlob: { sha256, size: bytes.byteLength } } } : sent;
  }

  async function mentionsIn(file: string, text: string): Promise<string[]> {
    const handles = screenMentionHandles(text);
    if (handles.length === 0) return [];
    const people = await drive().request("GET", `${files(file)}/viewer/people`, ViewerPeople);
    if (!people.ok) return [];
    const byHandle = new Map(people.data.people.map((person) => [person.login.toLowerCase(), person.id]));
    return [...new Set(handles.flatMap((handle) => byHandle.get(handle) ?? []))];
  }

  type Uploaded =
    | { ok: true; refs: DriveCommentImageRef[] }
    | { ok: false; refusal: "invalid"; failure?: never }
    | { ok: false; refusal: "failed"; failure: Exclude<DriveResult<unknown>, { ok: true }> };

  async function uploadImages(encoded: readonly string[]): Promise<Uploaded> {
    const refs: DriveCommentImageRef[] = [];
    for (const value of encoded) {
      const bytes = new Uint8Array(Buffer.from(value, "base64"));
      const mediaType = imageTypeOf(bytes);
      if (!mediaType || bytes.byteLength > maxDriveCommentImageBytes) return { ok: false, refusal: "invalid" };
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const sent = await drive().upload(sha256, bytes);
      if (!sent.ok) return { ok: false, refusal: "failed", failure: sent };
      refs.push({ sha256, size: bytes.byteLength, mediaType });
    }
    return { ok: true, refs };
  }

  async function overviewOf(file: string): Promise<DriveResult<Overview>> {
    return drive().request("GET", `${files(file)}/viewer/overview`, Overview);
  }

  async function proposalIds(file: string): Promise<DriveResult<Map<string, string>>> {
    const opened = await drive().request("GET", files(file), Focus);
    if (!opened.ok) return opened;
    const listed = await drive().request("GET", `${files(opened.data.fileId)}/proposals`, ScreenProposalList);
    if (!listed.ok) return listed;
    return { ok: true, data: new Map(listed.data.proposals.map((proposal) => [proposal.key, proposal.id])) };
  }

  async function drawingTarget(file: string, overview: Overview, screen: string, version: number) {
    const entry = overview.screens.find((meta) => meta.id === screen)?.versions.find((v) => v.v === version);
    if (!entry) return null;
    if (!entry.proposal) return { item: file, entry };
    const ids = await proposalIds(file);
    if (!ids.ok) return null;
    return { item: ids.data.get(entry.proposal) ?? file, entry };
  }

  async function sourceOf(file: string, screen: string, version: number): Promise<DriveResult<string>> {
    const found = await drive().bytes(`${files(file)}/screens/${screen}/versions/${version}/html`, maxSourceBytes);
    if (!found.ok) return found;
    return { ok: true, data: new TextDecoder().decode(found.data.bytes) };
  }

  function drawn(c: Context, detail: ScreenDetail, proposal: string | null) {
    const latest = detail.versions.find((version) => version.number === detail.latestVersion);
    return c.json(
      {
        screen: detail.key,
        version: detail.latestVersion,
        proposal,
        width: latest?.width ?? 1280,
        height: latest?.height ?? 800,
      },
      201,
    );
  }

  app.get("/:file/api/me", async (c) => {
    const file = fileOf(c);
    const [me, people] = await Promise.all([
      drive().request("GET", "/me", DriveMe),
      file ? drive().request("GET", `${files(file)}/viewer/people`, ViewerPeople) : null,
    ]);
    if (!me.ok) return failed(c, me);
    const mine = people?.ok ? people.data.people.find((person) => person.id === me.data.id) : undefined;
    return c.json({
      auth: true,
      user: {
        login: screenPersonHandle(me.data.email),
        name: me.data.name ?? me.data.email,
        avatar: personPicture({ id: me.data.id, picture: mine?.avatar }),
      },
      ai: true,
    });
  });

  app.get("/:file/api/focus", async (c) => {
    const file = fileOf(c);
    if (!file) return refuse(c, "not_found", 404);
    const found = await drive().request("GET", files(file), Focus);
    return found.ok ? c.json({ proposal: found.data.proposal?.key ?? null }) : failed(c, found);
  });

  app.get("/:file/api/overview", compress({ encoding: "gzip" }), etag(), async (c) => {
    const file = fileOf(c);
    if (!file) return refuse(c, "not_found", 404);
    const found = await drive().request("GET", `${files(file)}/viewer/overview`, Passed);
    return found.ok ? c.json(found.data, 200, { "cache-control": "private, no-cache" }) : failed(c, found);
  });

  app.get("/:file/api/people", async (c) => {
    const file = fileOf(c);
    if (!file) return refuse(c, "not_found", 404);
    const found = await drive().request("GET", `${files(file)}/viewer/people`, ViewerPeople);
    if (!found.ok) return failed(c, found);
    return c.json(
      found.data.people.map((person) => ({
        ...person,
        avatar: personPicture({ id: person.id, picture: person.avatar }),
      })),
    );
  });

  app.get("/:file/api/comments/:screen", async (c) => {
    const file = fileOf(c);
    const screen = ScreenKey.safeParse(c.req.param("screen"));
    if (!file || !screen.success) return refuse(c, "not_found", 404);
    const found = await drive().request("GET", `${files(file)}/viewer/comments/${screen.data}`, CommentsAnswer);
    return found.ok ? c.json(found.data.comments) : failed(c, found);
  });

  app.get("/:file/api/screens/:screen/:asset", async (c) => {
    const file = fileOf(c);
    const screen = ScreenKey.safeParse(c.req.param("screen"));
    const asset = Asset.exec(c.req.param("asset"));
    if (!file || !screen.success || !asset) return refuse(c, "not_found", 404);
    const version = Number(asset[1]);
    const kind = asset[2];
    if (kind === "png" || kind === "thumb.webp") {
      const thumb = kind === "thumb.webp";
      const shot = await drive().bytes(
        `${files(file)}/screens/${screen.data}/versions/${version}/${thumb ? "thumb" : "shot"}`,
        maxShotBytes,
      );
      if (!shot.ok) return failed(c, shot);
      return new Response(new Uint8Array(shot.data.bytes), {
        headers: {
          "content-type": thumb && isWebp(shot.data.bytes) ? "image/webp" : "image/png",
          "x-content-type-options": "nosniff",
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    }
    if (kind === "source") {
      const source = await sourceOf(file, screen.data, version);
      if (!source.ok) return failed(c, source);
      return new Response(source.data, {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-content-type-options": "nosniff",
          "cache-control": "private, no-store",
        },
      });
    }
    const composed = await drive().request(
      "GET",
      `${files(file)}/viewer/screens/${screen.data}/versions/${version}/composed`,
      Composed,
    );
    if (!composed.ok) return failed(c, composed);
    if (kind === "export.html") {
      return new Response(composed.data.html, {
        headers: sandboxed({
          "content-security-policy": "sandbox",
          "content-disposition": `attachment; filename="${screen.data}-v${version}.html"`,
        }),
      });
    }
    return new Response(await withScreenBridges(composed.data.html), { headers: sandboxed() });
  });

  app.post("/:file/api/comments", async (c) => {
    const file = fileOf(c);
    const input = await bodyOf(c, CommentBody);
    if (!file || !input) return refuse(c, "invalid");
    if (!input.text && !input.images?.length) return refuse(c, "invalid");
    const images = await uploadImages(input.images ?? []);
    if (!images.ok) return images.refusal === "invalid" ? refuse(c, "invalid") : failed(c, images.failure);
    const mentions = await mentionsIn(file, input.text);
    const overview = await overviewOf(file);
    if (!overview.ok) return failed(c, overview);
    let item: string;
    if (input.replyTo) {
      const parent = overview.data.notes.find((note) => note.id === input.replyTo);
      if (!parent) return refuse(c, "not_found", 404);
      item = parent.item;
    } else {
      const target = await drawingTarget(file, overview.data, input.screen, input.version);
      if (!target) return refuse(c, "not_found", 404);
      item = target.item;
    }
    const els = input.els?.length ? input.els : input.el ? [input.el] : undefined;
    const added = await drive().request("POST", `/items/${item}/comments`, CommentId, {
      body: input.text,
      parentId: input.replyTo ?? null,
      ...(images.refs.length ? { images: images.refs } : {}),
      ...(mentions.length ? { mentions } : {}),
      ...(input.replyTo
        ? {}
        : {
            screen: {
              screen: input.screen,
              version: input.version,
              ...(els ? { els } : {}),
              ...(input.point ? { point: input.point } : {}),
            },
          }),
    });
    if (!added.ok) return failed(c, added);
    const listed = await drive().request("GET", `${files(file)}/viewer/comments/${input.screen}`, CommentsAnswer);
    const entry = listed.ok ? listed.data.comments.find((comment) => comment.id === added.data.id) : undefined;
    return c.json(entry ?? { id: added.data.id }, 201);
  });

  app.patch("/:file/api/comments/:comment", async (c) => {
    const file = fileOf(c);
    const comment = DriveId.safeParse(c.req.param("comment"));
    const input = await bodyOf(c, EditCommentText);
    if (!file || !comment.success) return refuse(c, "not_found", 404);
    if (!input) return refuse(c, "invalid");
    const overview = await overviewOf(file);
    if (!overview.ok) return failed(c, overview);
    const note = overview.data.notes.find((entry) => entry.id === comment.data);
    if (!note) return refuse(c, "not_found", 404);
    const mentions = await mentionsIn(file, input.text);
    const edited = await drive().request("PATCH", `/items/${note.item}/comments/${comment.data}`, DriveComment, {
      body: input.text,
      ...(mentions.length ? { mentions } : {}),
    });
    if (!edited.ok) return failed(c, edited);
    return c.json({ id: comment.data, text: edited.data.body ?? input.text, edited: edited.data.edited ?? null });
  });

  app.get("/:file/api/attachments/:screen/:name", async (c) => {
    const file = fileOf(c);
    const name = AttachmentFile.exec(c.req.param("name"));
    if (!file || !name) return refuse(c, "not_found", 404);
    const overview = await overviewOf(file);
    if (!overview.ok) return failed(c, overview);
    const note = overview.data.notes.find((entry) => entry.id === name[1]);
    if (!note || note.screen !== c.req.param("screen")) return refuse(c, "not_found", 404);
    const image = await drive().bytes(
      `/items/${note.item}/comments/${note.id}/images/${name[2]}`,
      maxDriveCommentImageBytes,
    );
    if (!image.ok) return failed(c, image);
    const type = imageTypeOf(image.data.bytes);
    if (!type) return refuse(c, "not_found", 404);
    return new Response(new Uint8Array(image.data.bytes), {
      headers: {
        "content-type": type,
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  });

  for (const action of ["delete", "resolve"] as const) {
    app.post(`/:file/api/comments/:comment/${action}`, async (c) => {
      const file = fileOf(c);
      const comment = DriveId.safeParse(c.req.param("comment"));
      if (!file || !comment.success) return refuse(c, "not_found", 404);
      const overview = await overviewOf(file);
      if (!overview.ok) return failed(c, overview);
      const note = overview.data.notes.find((entry) => entry.id === comment.data);
      if (!note) return refuse(c, "not_found", 404);
      if (action === "delete") {
        const deleted = await drive().request("DELETE", `/items/${note.item}/comments/${note.id}`, Deleted);
        return deleted.ok ? c.json({ screen: note.screen, removed: [note.id] }) : failed(c, deleted);
      }
      const input = (await bodyOf(c, ResolveBody)) ?? {};
      const resolved = await drive().request("POST", `/items/${note.item}/comments/${note.id}/resolve`, CommentId, {
        reopen: input.reopen === true,
      });
      return resolved.ok ? c.json({ screen: note.screen, resolved: !input.reopen }) : failed(c, resolved);
    });
  }

  app.post("/:file/api/proposals/:proposal/:action", async (c) => {
    const file = fileOf(c);
    const key = ScreenKey.safeParse(c.req.param("proposal"));
    const action = c.req.param("action");
    if (!file || !key.success) return refuse(c, "not_found", 404);
    if (action !== "approve" && action !== "archive" && action !== "reopen" && action !== "restore") {
      return refuse(c, `${action}_unsupported`);
    }
    const ids = await proposalIds(file);
    if (!ids.ok) return failed(c, ids);
    const proposal = ids.data.get(key.data);
    if (!proposal) return refuse(c, "not_found", 404);
    const input =
      action === "approve" || action === "reopen"
        ? ((await bodyOf(c, ApproveBody)) ?? {})
        : action === "archive"
          ? ((await bodyOf(c, ArchiveBody)) ?? {})
          : {};
    const done = await drive().request("POST", `${files(proposal)}/${action}`, Passed, input);
    return done.ok ? c.json({ proposal: key.data }) : failed(c, done);
  });

  app.post("/:file/api/screens/:screen/:action", async (c) => {
    const file = fileOf(c);
    const screen = ScreenKey.safeParse(c.req.param("screen"));
    const action = c.req.param("action");
    if (!file || !screen.success) return refuse(c, "not_found", 404);
    if (action === "restore") {
      const restored = await drive().request("POST", `${files(file)}/screens/${screen.data}/restore`, ScreenDetail, {});
      return restored.ok ? c.json({ screen: screen.data }) : failed(c, restored);
    }
    if (action !== "edit" && action !== "duplicate" && action !== "revert") return refuse(c, `${action}_unsupported`);
    const edited = action === "edit" ? await bodyOf(c, EditBody) : null;
    const input = action === "edit" ? edited : await bodyOf(c, VersionBody);
    if (!input) return refuse(c, "invalid");
    const overview = await overviewOf(file);
    if (!overview.ok) return failed(c, overview);
    const meta = overview.data.screens.find((entry) => entry.id === screen.data);
    const latest = meta?.versions.at(-1);
    const target = await drawingTarget(
      file,
      overview.data,
      screen.data,
      action === "revert" && latest ? latest.v : input.version,
    );
    if (!meta || !target) return refuse(c, "not_found", 404);
    let html: string;
    if (edited) html = edited.html;
    else {
      const source = await sourceOf(file, screen.data, input.version);
      if (!source.ok) return failed(c, source);
      html = source.data;
    }
    const proposal = target.entry.proposal;
    const content = await htmlPayload(html);
    if (!content.ok) return failed(c, content);
    if (action === "duplicate") {
      const made = await drive().request("POST", `${files(target.item)}/screens`, ScreenDetail, {
        name: `${meta.name} · 2`.slice(0, 200),
        section: meta.section,
        ...content.data,
        variantOf: screen.data,
        width: target.entry.width,
        height: target.entry.height,
      });
      return made.ok ? drawn(c, made.data, proposal) : failed(c, made);
    }
    const saved = await drive().request("POST", `${files(target.item)}/screens/${screen.data}/versions`, ScreenDetail, {
      ...content.data,
      width: target.entry.width,
      height: target.entry.height,
    });
    return saved.ok ? drawn(c, saved.data, proposal) : failed(c, saved);
  });

  app.get("/:file/api/components", async (c) => {
    const file = fileOf(c);
    if (!file) return refuse(c, "not_found", 404);
    const [parts, usage] = await Promise.all([
      drive().request("GET", `${files(file)}/parts`, ScreenPartList),
      drive().request("GET", `${files(file)}/part-usage`, PartUsageAnswer),
    ]);
    if (!parts.ok) return failed(c, parts);
    if (!usage.ok) return failed(c, usage);
    return c.json(
      parts.data.parts.map((part) => {
        const used = usage.data.parts[part.name];
        return {
          id: part.name,
          name: part.name,
          legacy: false,
          version: part.latest,
          versions: part.latest,
          screens: used?.screens ?? 0,
          following: used?.following ?? 0,
          official: used?.official ?? 0,
          outdated: used?.outdated ?? 0,
        };
      }),
    );
  });

  app.get("/:file/api/components/:part", async (c) => {
    const file = fileOf(c);
    const part = ScreenKey.safeParse(c.req.param("part"));
    if (!file || !part.success) return refuse(c, "not_found", 404);
    const version = z.coerce.number().int().positive().safeParse(c.req.query("version"));
    const [found, usage] = await Promise.all([
      drive().request(
        "GET",
        `${files(file)}/parts/${part.data}${version.success ? `?version=${version.data}` : ""}`,
        ScreenPartDetail,
      ),
      drive().request("GET", `${files(file)}/part-usage`, PartUsageAnswer),
    ]);
    if (!found.ok) return failed(c, found);
    if (!usage.ok) return failed(c, usage);
    const used = usage.data.parts[part.data];
    return c.json({
      id: found.data.name,
      name: found.data.name,
      version: found.data.version,
      latest: found.data.versions[0]?.number ?? found.data.version,
      versions: found.data.versions.map((entry) => ({
        v: entry.number,
        note: entry.note,
        by: entry.author?.name ?? null,
        at: entry.createdAt,
      })),
      usage: used?.usage ?? [],
      following: used?.following ?? 0,
      official: used?.official ?? 0,
      screens: used?.screens ?? 0,
      html: found.data.html,
    });
  });

  app.get("/:file/api/components/:part/:asset", async (c) => {
    const file = fileOf(c);
    const part = ScreenKey.safeParse(c.req.param("part"));
    const asset = PartAsset.exec(c.req.param("asset"));
    if (!file || !part.success || !asset) return refuse(c, "not_found", 404);
    const found = await drive().request(
      "GET",
      `${files(file)}/parts/${part.data}?version=${asset[1]}`,
      ScreenPartDetail,
    );
    if (!found.ok) return failed(c, found);
    const html = found.data.html.slice(0, maxScreenPartChars);
    return new Response(`<!doctype html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`, {
      headers: sandboxed(),
    });
  });

  app.post("/:file/api/components/:part/link", async (c) => {
    const file = fileOf(c);
    const part = ScreenKey.safeParse(c.req.param("part"));
    if (!file || !part.success) return refuse(c, "not_found", 404);
    const input = (await bodyOf(c, LinkBody)) ?? {};
    const linked = await drive().request("POST", `${files(file)}/parts/${part.data}/link`, LinkedAnswer, {
      ...(input.dryRun ? { dryRun: true } : {}),
    });
    return linked.ok ? c.json(linked.data) : failed(c, linked);
  });

  app.post("/:file/api/screens/:screen/parts/:action", async (c) => {
    const file = fileOf(c);
    const screen = ScreenKey.safeParse(c.req.param("screen"));
    const action = c.req.param("action");
    if (!file || !screen.success) return refuse(c, "not_found", 404);
    if (action !== "update" && action !== "keep") return refuse(c, "not_found", 404);
    const done = await drive().request("POST", `${files(file)}/screens/${screen.data}/parts/${action}`, Passed, {});
    return done.ok ? c.json(done.data) : failed(c, done);
  });

  app.post("/:file/api/stickies", async (c) => {
    const file = fileOf(c);
    const input = await bodyOf(c, StickyBody);
    if (!file || !input || !input.text) return refuse(c, "invalid");
    const made = await drive().request("POST", `${files(file)}/stickies`, ScreenSticky, {
      text: input.text,
      ...(input.color ? { color: input.color } : {}),
      section: input.section ?? null,
      x: Math.round(input.x ?? 0),
      y: Math.round(input.y ?? 0),
    });
    return made.ok ? c.json({ id: made.data.id, text: made.data.text, color: made.data.color }, 201) : failed(c, made);
  });

  app.post("/:file/api/stickies/:sticky/:action?", async (c) => {
    const file = fileOf(c);
    const sticky = DriveId.safeParse(c.req.param("sticky"));
    if (!file || !sticky.success) return refuse(c, "not_found", 404);
    const path = `${files(file)}/stickies/${sticky.data}`;
    if (c.req.param("action") === "delete") {
      const removed = await drive().request("DELETE", path, Passed);
      return removed.ok ? c.json({ removed: true }) : failed(c, removed);
    }
    const input = await bodyOf(c, StickyBody);
    if (!input) return refuse(c, "invalid");
    const changed = await drive().request("PATCH", path, ScreenSticky, {
      ...(input.text ? { text: input.text } : {}),
      ...(input.color ? { color: input.color } : {}),
      ...(input.section !== undefined ? { section: input.section } : {}),
      ...(input.x !== undefined ? { x: Math.round(input.x) } : {}),
      ...(input.y !== undefined ? { y: Math.round(input.y) } : {}),
    });
    return changed.ok ? c.json({ id: changed.data.id }) : failed(c, changed);
  });

  app.all("/:file/api/*", (c) => refuse(c, "not_found", 404));

  return app;
}
