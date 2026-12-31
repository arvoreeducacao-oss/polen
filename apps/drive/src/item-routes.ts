import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  AccessRequestBody,
  CreateFolderBody,
  DriveDirectoryQuery,
  DriveId,
  DrivePersonFacesQuery,
  DriveSharedQuery,
  DriveTitle,
  GrantBody,
  MoveIntoDriveBody,
  MoveItemsBody,
  RestoreVersionBody,
  WriteVersionBody,
} from "@polen/shared";
import type { DriveEnv } from "./auth.ts";
import type { Sql } from "@polen/service";
import type { BlobStore } from "./blob-store.ts";
import {
  DriveFailure,
  addVersion,
  createFolder,
  getItem,
  getVersion,
  listChildren,
  moveIntoDrive,
  listVersions,
  renameItem,
  restoreVersion,
} from "./items.ts";
import { moveItems } from "./moves.ts";
import { notifyDocumentMentions } from "./document-mentions.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import {
  accessList,
  dismissRequest,
  personFaces,
  requestAccess,
  searchDirectory,
  setGrant,
  sharedWithMe,
} from "./sharing.ts";
import { createTeamFolder, listTeamFolders } from "./team-folders.ts";

const RenameBody = z.object({ title: DriveTitle }).strict();
const VersionNumber = z.coerce.number().int().positive();

async function body<T>(c: Context<DriveEnv>, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

function idParam(c: Context<DriveEnv>, name: string): string {
  const parsed = DriveId.safeParse(c.req.param(name));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

export function itemRoutes(sql: Sql, blobs: BlobStore, notifier: DriveNotifier = silentNotifier): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.get("/mine", async (c) => c.json({ items: await listChildren(sql, c.get("caller"), null) }));

  routes.get("/folders/:id/children", async (c) =>
    c.json({ items: await listChildren(sql, c.get("caller"), idParam(c, "id")) }),
  );

  routes.post("/folders", async (c) => {
    const input = await body(c, CreateFolderBody);
    if (input.teamGroupId === undefined) return c.json(await createFolder(sql, c.get("caller"), input), 201);
    if (input.parentId !== null) throw new DriveFailure("invalid", 400);
    return c.json(
      await createTeamFolder(sql, c.get("caller"), { title: input.title, groupId: input.teamGroupId }),
      201,
    );
  });

  routes.get("/team-folders", async (c) => c.json(await listTeamFolders(sql, c.get("caller"))));

  routes.post("/items", async (c) => {
    const { mentions, ...input } = await body(c, MoveIntoDriveBody);
    const created = await moveIntoDrive(sql, c.get("caller"), input);
    await notifyDocumentMentions(sql, notifier, c.get("caller"), {
      itemId: created.id,
      version: created.currentVersion,
      manifest: input.manifest,
      mentions,
    });
    return c.json(created, 201);
  });

  routes.get("/items/:id", async (c) => c.json(await getItem(sql, c.get("caller"), idParam(c, "id"))));

  routes.patch("/items/:id", async (c) => {
    const input = await body(c, RenameBody);
    return c.json(await renameItem(sql, c.get("caller"), idParam(c, "id"), input.title));
  });

  routes.post("/items/:id/versions", async (c) => {
    const { mentions, ...input } = await body(c, WriteVersionBody);
    const written = await addVersion(sql, c.get("caller"), idParam(c, "id"), input);
    await notifyDocumentMentions(sql, notifier, c.get("caller"), {
      itemId: written.id,
      version: written.currentVersion,
      manifest: input.manifest,
      mentions,
    });
    return c.json(written, 201);
  });

  routes.get("/items/:id/versions", async (c) =>
    c.json({ versions: await listVersions(sql, c.get("caller"), idParam(c, "id")) }),
  );

  routes.post("/items/:id/versions/:number/restore", async (c) => {
    const number = VersionNumber.safeParse(c.req.param("number"));
    if (!number.success) throw new DriveFailure("not_found", 404);
    const input = await body(c, RestoreVersionBody);
    return c.json(
      await restoreVersion(sql, blobs, c.get("caller"), idParam(c, "id"), number.data, input.baseVersion),
      201,
    );
  });

  routes.get("/items/:id/versions/:number", async (c) => {
    const number = VersionNumber.safeParse(c.req.param("number"));
    if (!number.success) throw new DriveFailure("not_found", 404);
    return c.json(await getVersion(sql, c.get("caller"), idParam(c, "id"), number.data));
  });

  routes.get("/items/:id/access", async (c) => c.json(await accessList(sql, c.get("caller"), idParam(c, "id"))));

  routes.put("/items/:id/grants", async (c) => {
    const input = await body(c, GrantBody);
    return c.json(await setGrant(sql, c.get("caller"), idParam(c, "id"), input, notifier));
  });

  routes.post("/items/:id/access-requests", async (c) => {
    const input = await body(c, AccessRequestBody);
    await requestAccess(sql, c.get("caller"), idParam(c, "id"), input.role, notifier);
    return c.json({ requested: true }, 201);
  });

  routes.delete("/items/:id/access-requests/:personId", async (c) =>
    c.json(await dismissRequest(sql, c.get("caller"), idParam(c, "id"), idParam(c, "personId"))),
  );

  routes.get("/shared", async (c) => {
    const query = DriveSharedQuery.safeParse({ q: c.req.query("q"), order: c.req.query("order") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ items: await sharedWithMe(sql, c.get("caller"), query.data) });
  });

  routes.get("/directory", async (c) => {
    const query = DriveDirectoryQuery.safeParse({ q: c.req.query("q") });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ results: await searchDirectory(sql, query.data.q) });
  });

  routes.get("/people/faces", async (c) => {
    const query = DrivePersonFacesQuery.safeParse({
      org: c.req.query("org")?.split(","),
      person: c.req.query("person")?.split(","),
    });
    if (!query.success) throw new DriveFailure("invalid", 400);
    return c.json({ faces: await personFaces(sql, query.data) });
  });

  routes.post("/move", async (c) => {
    const input = await body(c, MoveItemsBody);
    return c.json(await moveItems(sql, c.get("caller"), input));
  });

  return routes;
}
