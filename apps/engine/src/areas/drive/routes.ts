import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  designFrameIdPattern,
  designPictureContentPattern,
  designPictureFramePattern,
  isDesignPictureWidth,
  AccessRequestBody,
  AddCommentBody,
  CreateScreensFileBody,
  ScreensFile,
  CreateHoldBody,
  DriveAdminFolders,
  DriveAdminMatchQuery,
  DriveAdminPeople,
  DriveHold,
  DriveHoldCount,
  DriveHoldList,
  DriveHoldPreviewQuery,
  ArtifactPreviewTheme,
  CreateFolderBody,
  DriveAccessList,
  DriveAlias,
  DriveAliasOpened,
  DriveAuditPage,
  DriveAuditQuery,
  DriveBlobDigest,
  DriveComment,
  DriveCommentImageType,
  DriveCommentList,
  DriveDirectoryQuery,
  DriveId,
  DriveItem,
  DriveMe,
  DriveMentionQuery,
  DriveMentionable,
  type DriveOfflineList,
  type DriveShortcutList,
  DrivePersonFaces,
  DrivePersonFacesQuery,
  DrivePolicy,
  DriveSaveBody,
  DriveSaveSource,
  DriveSearchQuery,
  DriveSearchResults,
  DriveSharedQuery,
  DriveTeamFolders,
  DriveTitle,
  DriveTrash,
  DriveTrashed,
  EditCommentBody,
  ResolveCommentBody,
  ShiftCellCommentsBody,
  ShiftCellCommentsResult,
  maxDriveCommentImageBytes,
  maxDriveCommentImages,
  ResolveEditBody,
  ScreenKey,
  DriveVersionList,
  DrivePrincipalSummary,
  GrantBody,
  MoveItemsBody,
  RestoreVersionBody,
  SetStatusBody,
  TrashItemsBody,
  DriveStatusHistory,
  DriveStatusSet,
  DriveRoomFiles,
  DriveRoomImagesBody,
  type DriveStatus,
} from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import type { DriveClient } from "./client.ts";
import type { PreviewSigner } from "../work/artifacts/preview-token.ts";
import type { DriveImporter } from "./continue.ts";
import type { DriveEditor } from "./edit.ts";
import { readBlob, readItem, readVersion } from "./offline-reads.ts";
import { failed, passThrough, reply } from "./reply.ts";
import { ArtifactSharedData } from "./shared-data.ts";
import { sharedDataRoutes } from "./shared-data-routes.ts";
import { itemDataRoutes, type DriveItemData } from "./item-data.ts";
import type { OfflineCopies } from "./offline.ts";
import type { DriveShortcuts } from "./shortcuts.ts";
import { drivePreviewUrl, linksOpenFromAdmin, pageHtmlEntry, pageLinksOpen, parsePageEntry } from "./preview.ts";
import { publicLink, type DriveLinks } from "./links.ts";
import { fileSecurityPolicy } from "../../http/file-headers.ts";
import type { DriveSaver } from "./save.ts";
import { screensCanvasViewRoutes } from "./screens-view-canvas.ts";
import { screensViewPath, screensViewRoutes } from "./screens-view.ts";
import { personDrawing, personDrawingRoute } from "./person-drawing.ts";
import { shareRoomImages } from "./room-images.ts";
import { uploadCommentImage } from "./comment-images.ts";
import type { FileService } from "../../files/service.ts";

const ItemList = z.object({ items: z.array(DriveItem) });
const Requested = z.object({ requested: z.literal(true) });
const DirectoryResults = z.object({ results: z.array(DrivePrincipalSummary) });
const Moved = z.object({ moved: z.number().int().nonnegative() });
const Released = z.object({ released: z.literal(true) });
const CommentDeleted = z.object({ deleted: z.literal(true) });
const RenameBody = z.object({ title: DriveTitle }).strict();
const VersionNumber = z.coerce.number().int().positive();
const maxListedLinks = 10_000;
const maxDesignPictureBytes = 8 * 1024 * 1024;
const LinkQuery = z.object({ kind: DriveSaveSource, id: z.string().min(1).max(64) });
const LocalId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const ScreenbookAddress = z.object({ itemId: DriveId, fileId: DriveId, proposal: ScreenKey.nullable() });

function idParam(c: Context, name: string): string | null {
  const parsed = DriveId.safeParse(c.req.param(name));
  return parsed.success ? parsed.data : null;
}

export type DriveLocal = {
  offline?: OfflineCopies | null;
  links: DriveLinks;
  saver: DriveSaver | null;
  importer?: DriveImporter | null;
  editor?: DriveEditor | null;
  previews?: PreviewSigner;
  itemData?: DriveItemData | null;
  files?: FileService | null;
  shortcuts?: DriveShortcuts | null;
};

const ThemeQuery = z.object({ theme: ArtifactPreviewTheme.default("light") });

export function driveRoutes(client: DriveClient | null, local: DriveLocal): Hono {
  const app = new Hono();

  app.get(personDrawingRoute, personDrawing);

  app.get("/links/all", async (c) => c.json({ links: await local.links.list(maxListedLinks) }));

  app.get("/links", async (c) => {
    const query = LinkQuery.safeParse({ kind: c.req.query("kind"), id: c.req.query("id") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const link = await local.links.get(query.data.kind, query.data.id);
    return c.json({ link: link ? publicLink(link) : null });
  });

  app.get("/offline", async (c) =>
    c.json(local.offline ? await local.offline.list() : ({ days: null, items: [] } satisfies DriveOfflineList)),
  );

  app.get("/shortcuts", async (c) =>
    c.json(
      local.shortcuts
        ? await local.shortcuts.list()
        : ({ pins: [], recent: [], frequent: [] } satisfies DriveShortcutList),
    ),
  );

  app.get("/status", async (c) => {
    if (!client?.connected()) return c.json({ state: "not_connected" } satisfies DriveStatus);
    const me = await client.request("GET", "/me", DriveMe);
    if (me.ok) return c.json({ state: "ready", person: me.data } satisfies DriveStatus);
    if (me.error === "device_revoked") {
      await local.offline?.wipe();
      return c.json({ state: "device_revoked" } satisfies DriveStatus);
    }
    return c.json({ state: "unreachable" } satisfies DriveStatus);
  });

  app.use("*", async (c, next) => {
    if (!client) return c.json({ error: "not_connected" }, 409);
    await next();
  });

  const drive = () => client as DriveClient;

  app.route(screensViewPath, screensCanvasViewRoutes(drive));
  app.route(screensViewPath, screensViewRoutes(drive));

  app.get("/screenbook-address/:product", async (c) => {
    const product = ScreenKey.safeParse(c.req.param("product"));
    const proposal = ScreenKey.optional().safeParse(c.req.query("proposal") || undefined);
    if (!product.success || !proposal.success) return c.json({ error: "not_found" }, 404);
    const query = proposal.data ? `?proposal=${proposal.data}` : "";
    return reply(c, await drive().request("GET", `/screenbook-address/${product.data}${query}`, ScreenbookAddress));
  });
  if (client) app.route("/", sharedDataRoutes(new ArtifactSharedData({ client, links: local.links })));
  if (local.itemData) app.route("/", itemDataRoutes(local.itemData));

  app.post("/shortcuts/opens/:id", async (c) => {
    const id = idParam(c, "id");
    const shortcuts = local.shortcuts;
    if (!id || !shortcuts) return c.json({ error: "not_found" }, 404);
    return reply(c, await shortcuts.opened(id), 201);
  });

  app.put("/shortcuts/pins/:id", async (c) => {
    const id = idParam(c, "id");
    const shortcuts = local.shortcuts;
    if (!id || !shortcuts) return c.json({ error: "not_found" }, 404);
    const pinned = await shortcuts.pin(id);
    if (pinned.ok) return c.json(pinned.data, 201);
    return failed(c, pinned);
  });

  app.delete("/shortcuts/pins/:id", async (c) => {
    const id = idParam(c, "id");
    if (!id || !local.shortcuts) return c.json({ error: "not_found" }, 404);
    const removed = await local.shortcuts.unpin(id);
    if (!removed.ok) return failed(c, removed);
    return c.body(null, 204);
  });

  app.get("/mine", async (c) => reply(c, await drive().request("GET", "/mine", ItemList)));

  app.get("/shared", async (c) => {
    const query = DriveSharedQuery.safeParse({ q: c.req.query("q"), order: c.req.query("order") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ order: query.data.order });
    if (query.data.q) params.set("q", query.data.q);
    return reply(c, await drive().request("GET", `/shared?${params.toString()}`, ItemList));
  });

  app.get("/team-folders", async (c) => reply(c, await drive().request("GET", "/team-folders", DriveTeamFolders)));

  app.get("/folders/:id/children", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/folders/${id}/children`, ItemList));
  });

  app.post("/folders", async (c) => {
    const body = await parseJson(c, CreateFolderBody);
    return reply(c, await drive().request("POST", "/folders", DriveItem, body), 201);
  });

  app.post("/screens-files", async (c) => {
    const body = await parseJson(c, CreateScreensFileBody);
    return reply(c, await drive().request("POST", "/screens-files", ScreensFile, body), 201);
  });

  app.get("/items/:id", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await readItem(drive(), local.offline ?? null, id));
  });

  app.patch("/items/:id", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, RenameBody);
    return reply(c, await drive().request("PATCH", `/items/${id}`, DriveItem, body));
  });

  app.get("/items/:id/versions", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/items/${id}/versions`, DriveVersionList));
  });

  app.post("/items/:id/versions/:number/restore", async (c) => {
    const id = idParam(c, "id");
    const number = VersionNumber.safeParse(c.req.param("number"));
    if (!id || !number.success) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, RestoreVersionBody);
    return reply(
      c,
      await drive().request("POST", `/items/${id}/versions/${number.data}/restore`, DriveItem, body),
      201,
    );
  });

  app.get("/items/:id/room-files", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/items/${id}/room-files`, DriveRoomFiles));
  });

  app.post("/items/:id/room-files", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const files = local.files;
    if (!files) return c.json({ error: "not_connected" }, 409);
    const body = await parseJson(c, DriveRoomImagesBody);
    return reply(c, await shareRoomImages(drive(), files, id, body));
  });

  app.get("/items/:id/versions/:number", async (c) => {
    const id = idParam(c, "id");
    const number = VersionNumber.safeParse(c.req.param("number"));
    if (!id || !number.success) return c.json({ error: "not_found" }, 404);
    return reply(c, await readVersion(drive(), local.offline ?? null, id, number.data));
  });

  app.get("/items/:id/versions/:number/preview-url", async (c) => {
    const id = idParam(c, "id");
    const number = VersionNumber.safeParse(c.req.param("number"));
    const signer = local.previews;
    if (!id || !number.success || !signer) return c.json({ error: "not_found" }, 404);
    const version = await readVersion(drive(), local.offline ?? null, id, number.data);
    if (!version.ok) return reply(c, version);
    const theme = ThemeQuery.safeParse(c.req.query());
    const chosen = theme.success ? theme.data.theme : "light";
    if (version.data.manifest.kind === "page") {
      const wanted = parsePageEntry(c.req.query());
      if (!pageHtmlEntry(version.data.manifest, wanted)) return c.json({ error: "not_found" }, 404);
      return c.json({
        url: drivePreviewUrl(signer, id, number.data, chosen, wanted),
        links: pageLinksOpen(version.data, wanted),
      });
    }
    if (version.data.manifest.kind !== "artifact") return c.json({ error: "not_found" }, 404);
    return c.json({
      url: drivePreviewUrl(signer, id, number.data, chosen),
      links: linksOpenFromAdmin(version.data, version.data.authorId),
    });
  });

  app.get("/aliases/:alias", async (c) => {
    const alias = DriveAlias.safeParse(c.req.param("alias"));
    if (!alias.success) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/aliases/${encodeURIComponent(alias.data)}`, DriveAliasOpened));
  });

  app.get("/items/:id/status", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/items/${id}/status`, DriveStatusHistory));
  });

  app.put("/items/:id/status", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, SetStatusBody);
    return reply(c, await drive().request("PUT", `/items/${id}/status`, DriveStatusSet, body));
  });

  app.get("/items/:id/blobs/:sha256", async (c) => {
    const id = idParam(c, "id");
    const digest = DriveBlobDigest.safeParse(c.req.param("sha256"));
    if (!id || !digest.success) return c.json({ error: "not_found" }, 404);
    const result = await readBlob(drive(), local.offline ?? null, id, digest.data);
    if (!result.ok) return reply(c, result);
    return new Response(result.data, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": "attachment",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": fileSecurityPolicy,
      },
    });
  });

  app.post("/items/:id/continue", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const importer = local.importer;
    if (!importer) return c.json({ error: "not_connected" }, 409);
    const result = await importer.continueConversation(id);
    if (result.ok) return c.json({ conversationId: result.conversationId }, 201);
    return failed(c, result);
  });

  app.get("/items/:id/comments", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/items/${id}/comments`, DriveCommentList));
  });

  app.post("/items/:id/comments", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, AddCommentBody);
    return reply(c, await drive().request("POST", `/items/${id}/comments`, DriveComment, body), 201);
  });

  app.post("/items/:id/comments/cell-shifts", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, ShiftCellCommentsBody);
    return reply(c, await drive().request("POST", `/items/${id}/comments/cell-shifts`, ShiftCellCommentsResult, body));
  });

  app.post("/items/:id/comments/:commentId/resolve", async (c) => {
    const id = idParam(c, "id");
    const commentId = idParam(c, "commentId");
    if (!id || !commentId) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, ResolveCommentBody);
    return reply(c, await drive().request("POST", `/items/${id}/comments/${commentId}/resolve`, DriveComment, body));
  });

  app.patch("/items/:id/comments/:commentId", async (c) => {
    const id = idParam(c, "id");
    const commentId = idParam(c, "commentId");
    if (!id || !commentId) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, EditCommentBody);
    return reply(c, await drive().request("PATCH", `/items/${id}/comments/${commentId}`, DriveComment, body));
  });

  app.get("/items/:id/design-pictures/:frameId", async (c) => {
    const id = idParam(c, "id");
    const frameId = c.req.param("frameId");
    const width = Number(c.req.query("width"));
    const content = c.req.query("content") ?? "";
    const frame = c.req.query("frame");
    if (
      !id ||
      !designFrameIdPattern.test(frameId) ||
      !isDesignPictureWidth(width) ||
      !designPictureContentPattern.test(content) ||
      (frame !== undefined && !designPictureFramePattern.test(frame))
    ) {
      return c.json({ error: "not_found" }, 404);
    }
    const found = await drive().bytes(
      `/items/${id}/design-pictures/${frameId}?width=${width}${frame ? `&frame=${frame}` : ""}&content=${content}`,
      maxDesignPictureBytes,
    );
    if (!found.ok) return reply(c, found);
    if (found.data.type.split(";")[0]?.trim() !== "image/webp") return c.json({ error: "invalid" }, 502);
    return new Response(found.data.bytes, {
      status: 200,
      headers: {
        "content-type": "image/webp",
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  });

  app.get("/items/:id/comments/:commentId/images/:position", async (c) => {
    const id = idParam(c, "id");
    const commentId = idParam(c, "commentId");
    const position = Number(c.req.param("position"));
    if (!id || !commentId || !Number.isInteger(position) || position < 0 || position >= maxDriveCommentImages) {
      return c.json({ error: "not_found" }, 404);
    }
    const found = await drive().bytes(
      `/items/${id}/comments/${commentId}/images/${position}`,
      maxDriveCommentImageBytes,
    );
    if (!found.ok) return reply(c, found);
    const type = DriveCommentImageType.safeParse(found.data.type.split(";")[0]?.trim());
    if (!type.success) return c.json({ error: "invalid" }, 502);
    return new Response(found.data.bytes, {
      status: 200,
      headers: {
        "content-type": type.data,
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
      },
    });
  });

  const commentImageBodyLimit = bodyLimit({
    maxSize: maxDriveCommentImageBytes + 64 * 1024,
    onError: (c) => c.json({ error: "value_too_large" }, 413),
  });

  app.post("/comment-images", commentImageBodyLimit, async (c) => {
    const form = await c.req.formData().catch(() => null);
    const image = form?.get("image");
    if (!image || typeof image === "string") return c.json({ error: "invalid" }, 400);
    if (image.size > maxDriveCommentImageBytes) return c.json({ error: "value_too_large" }, 413);
    return reply(c, await uploadCommentImage(drive(), new Uint8Array(await image.arrayBuffer())), 201);
  });

  app.get("/items/:id/mentionable", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const query = DriveMentionQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ q: query.data.q });
    return reply(c, await drive().request("GET", `/items/${id}/mentionable?${params.toString()}`, DriveMentionable));
  });

  app.delete("/items/:id/comments/:commentId", async (c) => {
    const id = idParam(c, "id");
    const commentId = idParam(c, "commentId");
    if (!id || !commentId) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("DELETE", `/items/${id}/comments/${commentId}`, CommentDeleted));
  });

  app.post("/items/:id/edit", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const editor = local.editor;
    if (!editor) return c.json({ error: "not_connected" }, 409);
    const result = await editor.open(id);
    if (result.ok) return c.json({ conversationId: result.conversationId, artifactId: result.artifactId }, 201);
    return failed(c, result);
  });

  app.get("/edits/:artifactId", async (c) => {
    const artifactId = LocalId.safeParse(c.req.param("artifactId"));
    if (!artifactId.success) return c.json({ error: "not_found" }, 404);
    return c.json({ edit: local.editor ? await local.editor.state(artifactId.data) : null });
  });

  app.post("/edits/:artifactId/resolve", async (c) => {
    const artifactId = LocalId.safeParse(c.req.param("artifactId"));
    if (!artifactId.success) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, ResolveEditBody);
    const editor = local.editor;
    if (!editor) return c.json({ error: "not_connected" }, 409);
    const result = await editor.resolve(artifactId.data, body.choice);
    if (result.ok) return c.json({ edit: result.edit });
    const status = passThrough.has(result.status) ? (result.status as 400 | 403 | 404 | 409 | 413) : 502;
    return c.json({ error: result.error }, result.error === "unreachable" ? 503 : status);
  });

  app.post("/edits/:artifactId/follow", async (c) => {
    const artifactId = LocalId.safeParse(c.req.param("artifactId"));
    if (!artifactId.success) return c.json({ error: "not_found" }, 404);
    const editor = local.editor;
    if (!editor) return c.json({ error: "not_connected" }, 409);
    const result = await editor.follow(artifactId.data);
    if (result.ok) return c.json({ edit: result.edit });
    const status = passThrough.has(result.status) ? (result.status as 400 | 403 | 404 | 409 | 413) : 502;
    return c.json({ error: result.error }, result.error === "unreachable" ? 503 : status);
  });

  app.get("/items/:id/access", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("GET", `/items/${id}/access`, DriveAccessList));
  });

  app.put("/items/:id/grants", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, GrantBody);
    return reply(c, await drive().request("PUT", `/items/${id}/grants`, DriveAccessList, body));
  });

  app.get("/directory", async (c) => {
    const query = DriveDirectoryQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ q: query.data.q });
    return reply(c, await drive().request("GET", `/directory?${params.toString()}`, DirectoryResults));
  });

  app.get("/people/faces", async (c) => {
    const query = DrivePersonFacesQuery.safeParse({
      org: c.req.query("org")?.split(","),
      person: c.req.query("person")?.split(","),
    });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams();
    if (query.data.org.length > 0) params.set("org", query.data.org.join(","));
    if (query.data.person.length > 0) params.set("person", query.data.person.join(","));
    return reply(c, await drive().request("GET", `/people/faces?${params.toString()}`, DrivePersonFaces));
  });

  app.get("/search", async (c) => {
    const query = DriveSearchQuery.safeParse({
      q: c.req.query("q"),
      kinds: c.req.queries("kind") ?? [],
      ownerId: c.req.query("ownerId"),
      folderId: c.req.query("folderId"),
      modifiedAfter: c.req.query("modifiedAfter"),
      modifiedBefore: c.req.query("modifiedBefore"),
      limit: c.req.query("limit"),
    });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ q: query.data.q, limit: String(query.data.limit) });
    for (const kind of query.data.kinds) params.append("kind", kind);
    if (query.data.ownerId) params.set("ownerId", query.data.ownerId);
    if (query.data.folderId) params.set("folderId", query.data.folderId);
    if (query.data.modifiedAfter) params.set("modifiedAfter", query.data.modifiedAfter);
    if (query.data.modifiedBefore) params.set("modifiedBefore", query.data.modifiedBefore);
    return reply(c, await drive().request("GET", `/search?${params.toString()}`, DriveSearchResults));
  });

  app.post("/items/:id/access-requests", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    const body = await parseJson(c, AccessRequestBody);
    return reply(c, await drive().request("POST", `/items/${id}/access-requests`, Requested, body), 201);
  });

  app.delete("/items/:id/access-requests/:personId", async (c) => {
    const id = idParam(c, "id");
    const personId = idParam(c, "personId");
    if (!id || !personId) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("DELETE", `/items/${id}/access-requests/${personId}`, DriveAccessList));
  });

  app.get("/admin/policy", async (c) => reply(c, await drive().request("GET", "/admin/policy", DrivePolicy)));

  app.put("/admin/policy", async (c) => {
    const body = await parseJson(c, DrivePolicy);
    return reply(c, await drive().request("PUT", "/admin/policy", DrivePolicy, body));
  });

  app.get("/admin/audit", async (c) => {
    const query = DriveAuditQuery.safeParse(c.req.query());
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query.data)) if (value !== undefined) params.set(key, String(value));
    return reply(c, await drive().request("GET", `/admin/audit?${params.toString()}`, DriveAuditPage));
  });

  app.get("/admin/holds", async (c) => reply(c, await drive().request("GET", "/admin/holds", DriveHoldList)));

  app.get("/admin/holds/preview", async (c) => {
    const query = DriveHoldPreviewQuery.safeParse({ kind: c.req.query("kind"), id: c.req.query("id") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ kind: query.data.kind, id: query.data.id });
    return reply(c, await drive().request("GET", `/admin/holds/preview?${params.toString()}`, DriveHoldCount));
  });

  app.post("/admin/holds", async (c) => {
    const body = await parseJson(c, CreateHoldBody);
    return reply(c, await drive().request("POST", "/admin/holds", DriveHold, body), 201);
  });

  app.delete("/admin/holds/:id", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("DELETE", `/admin/holds/${id}`, Released));
  });

  app.get("/admin/people", async (c) => {
    const query = DriveAdminMatchQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ q: query.data.q });
    return reply(c, await drive().request("GET", `/admin/people?${params.toString()}`, DriveAdminPeople));
  });

  app.get("/admin/folders", async (c) => {
    const query = DriveAdminMatchQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) return c.json({ error: "invalid" }, 400);
    const params = new URLSearchParams({ q: query.data.q });
    return reply(c, await drive().request("GET", `/admin/folders?${params.toString()}`, DriveAdminFolders));
  });

  app.post("/save", async (c) => {
    const body = await parseJson(c, DriveSaveBody);
    const saver = local.saver;
    if (!saver) return c.json({ error: "not_connected" }, 409);
    const result = await saver.save(body);
    if (result.ok) return c.json({ item: result.item, link: result.link }, 201);
    return failed(c, result);
  });

  app.post("/move", async (c) => {
    const body = await parseJson(c, MoveItemsBody);
    return reply(c, await drive().request("POST", "/move", Moved, body));
  });

  app.get("/trash", async (c) => reply(c, await drive().request("GET", "/trash", DriveTrash)));

  app.post("/trash", async (c) => {
    const body = await parseJson(c, TrashItemsBody);
    return reply(c, await drive().request("POST", "/trash", DriveTrashed, body));
  });

  app.post("/trash/:id/restore", async (c) => {
    const id = idParam(c, "id");
    if (!id) return c.json({ error: "not_found" }, 404);
    return reply(c, await drive().request("POST", `/trash/${id}/restore`, DriveItem));
  });

  return app;
}
