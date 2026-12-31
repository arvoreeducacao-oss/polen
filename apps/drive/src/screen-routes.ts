import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  ApproveProposalBody,
  ArchiveProposalBody,
  ArchiveScreenBody,
  ArrangeScreensBody,
  CreateProposalBody,
  LinkScreensBody,
  UpdateStickyBody,
  WritePartRequest,
  WriteStickyBody,
  CreateScreenRequest,
  CreateScreensFileBody,
  DriveId,
  ScreenKey,
  ScreenReason,
  ScreenVersionRequest,
  ScreensHeadBody,
  SetOfficialBody,
  UpdateScreenBody,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveEnv } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { DriveFailure } from "./items.ts";
import { keepOfficialParts, linkPartCopies, partUsage, updateOfficialParts } from "./screen-components.ts";
import { ScreenShots, type ShotAsset } from "./screen-shots.ts";
import { screenbookAddress } from "./screenbook-import/address.ts";
import { composedScreen, viewerNotesOf, viewerOverview, viewerPeople } from "./screens-viewer.ts";
import {
  addSticky,
  linkScreens,
  listLinks,
  listParts,
  listStickies,
  readPart,
  removeSticky,
  updateSticky,
  writePart,
} from "./screen-parts.ts";
import {
  addScreenVersion,
  approveProposal,
  archiveProposal,
  reopenProposal,
  restoreProposal,
  createProposal,
  listProposals,
  archiveScreen,
  arrangeScreens,
  createScreen,
  createScreensFile,
  getScreen,
  getScreensFile,
  readScreenAsset,
  restoreScreen,
  setOfficialVersion,
  setScreensHead,
  updateScreen,
  withHtml,
  type ScreenAsset,
} from "./screens.ts";

const VersionNumber = z.coerce.number().int().positive();

async function body<T>(c: Context<DriveEnv>, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new DriveFailure("invalid", 400);
  return parsed.data;
}

function fileId(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("id"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

function screenKey(c: Context<DriveEnv>): string {
  const parsed = ScreenKey.safeParse(c.req.param("key"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

function stickyId(c: Context<DriveEnv>): string {
  const parsed = DriveId.safeParse(c.req.param("sticky"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

function versionNumber(c: Context<DriveEnv>): number {
  const parsed = VersionNumber.safeParse(c.req.param("number"));
  if (!parsed.success) throw new DriveFailure("not_found", 404);
  return parsed.data;
}

const assetHeaders: Record<ScreenAsset | ShotAsset, Record<string, string>> = {
  html: {
    "content-type": "text/plain; charset=utf-8",
    "content-security-policy": "sandbox; default-src 'none'",
  },
  shot: {
    "content-type": "application/octet-stream",
    "content-security-policy": "sandbox; default-src 'none'",
  },
  thumb: {
    "content-type": "application/octet-stream",
    "content-security-policy": "sandbox; default-src 'none'",
  },
};

const LinkCopiesBody = z.object({ dryRun: z.boolean().optional() }).strict();
const UpdatePartsBody = z.object({ reason: ScreenReason.optional() }).strict();

export function screenRoutes(
  sql: Sql,
  store: BlobStore,
  shots: ScreenShots = new ScreenShots(sql, store, null),
): Hono<DriveEnv> {
  const routes = new Hono<DriveEnv>();

  routes.post("/screens-files", async (c) =>
    c.json(await createScreensFile(sql, c.get("caller"), await body(c, CreateScreensFileBody)), 201),
  );

  routes.get("/screens-files/:id", async (c) => c.json(await getScreensFile(sql, c.get("caller"), fileId(c))));

  routes.put("/screens-files/:id/head", async (c) => {
    const input = await body(c, ScreensHeadBody);
    return c.json(await setScreensHead(sql, c.get("caller"), fileId(c), input.headHtml));
  });

  routes.put("/screens-files/:id/sections", async (c) =>
    c.json(await arrangeScreens(sql, c.get("caller"), fileId(c), await body(c, ArrangeScreensBody))),
  );

  routes.get("/screens-files/:id/proposals", async (c) => c.json(await listProposals(sql, c.get("caller"), fileId(c))));

  routes.post("/screens-files/:id/proposals", async (c) =>
    c.json(await createProposal(sql, c.get("caller"), fileId(c), await body(c, CreateProposalBody)), 201),
  );

  routes.post("/screens-files/:id/approve", async (c) =>
    c.json(await approveProposal(sql, c.get("caller"), fileId(c), await body(c, ApproveProposalBody))),
  );

  routes.post("/screens-files/:id/archive", async (c) => {
    const input = await body(c, ArchiveProposalBody);
    return c.json(await archiveProposal(sql, c.get("caller"), fileId(c), input.reason));
  });

  routes.post("/screens-files/:id/reopen", async (c) =>
    c.json(await reopenProposal(sql, c.get("caller"), fileId(c), await body(c, ApproveProposalBody))),
  );

  routes.post("/screens-files/:id/restore", async (c) =>
    c.json(await restoreProposal(sql, c.get("caller"), fileId(c))),
  );

  routes.post("/screens-files/:id/screens", async (c) =>
    c.json(
      await createScreen(
        sql,
        store,
        c.get("caller"),
        fileId(c),
        await withHtml(sql, store, c.get("caller"), await body(c, CreateScreenRequest)),
      ),
      201,
    ),
  );

  routes.get("/screens-files/:id/screens/:key", async (c) =>
    c.json(await getScreen(sql, c.get("caller"), fileId(c), screenKey(c))),
  );

  routes.patch("/screens-files/:id/screens/:key", async (c) =>
    c.json(await updateScreen(sql, c.get("caller"), fileId(c), screenKey(c), await body(c, UpdateScreenBody))),
  );

  routes.post("/screens-files/:id/screens/:key/versions", async (c) =>
    c.json(
      await addScreenVersion(
        sql,
        store,
        c.get("caller"),
        fileId(c),
        screenKey(c),
        await withHtml(sql, store, c.get("caller"), await body(c, ScreenVersionRequest)),
      ),
      201,
    ),
  );

  routes.post("/screens-files/:id/screens/:key/official", async (c) =>
    c.json(await setOfficialVersion(sql, c.get("caller"), fileId(c), screenKey(c), await body(c, SetOfficialBody))),
  );

  routes.post("/screens-files/:id/screens/:key/archive", async (c) => {
    const input = await body(c, ArchiveScreenBody);
    return c.json(await archiveScreen(sql, c.get("caller"), fileId(c), screenKey(c), input.reason));
  });

  routes.post("/screens-files/:id/screens/:key/restore", async (c) =>
    c.json(await restoreScreen(sql, c.get("caller"), fileId(c), screenKey(c))),
  );

  routes.get("/screens-files/:id/parts", async (c) => c.json(await listParts(sql, c.get("caller"), fileId(c))));

  routes.get("/screens-files/:id/part-usage", async (c) => c.json(await partUsage(sql, c.get("caller"), fileId(c))));

  routes.post("/screens-files/:id/parts/:key/link", async (c) => {
    const input = await body(c, LinkCopiesBody);
    return c.json(await linkPartCopies(sql, store, c.get("caller"), fileId(c), screenKey(c), input.dryRun ?? false));
  });

  routes.post("/screens-files/:id/screens/:key/parts/update", async (c) => {
    const input = await body(c, UpdatePartsBody);
    return c.json(await updateOfficialParts(sql, c.get("caller"), fileId(c), screenKey(c), input.reason));
  });

  routes.post("/screens-files/:id/screens/:key/parts/keep", async (c) =>
    c.json(await keepOfficialParts(sql, c.get("caller"), fileId(c), screenKey(c))),
  );

  routes.get("/screens-files/:id/parts/:key", async (c) => {
    const version = c.req.query("version");
    const parsed = version === undefined ? undefined : VersionNumber.safeParse(version);
    if (parsed && !parsed.success) throw new DriveFailure("not_found", 404);
    return c.json(await readPart(sql, store, c.get("caller"), fileId(c), screenKey(c), parsed?.data));
  });

  routes.put("/screens-files/:id/parts/:key", async (c) =>
    c.json(
      await writePart(
        sql,
        store,
        c.get("caller"),
        fileId(c),
        screenKey(c),
        await withHtml(sql, store, c.get("caller"), await body(c, WritePartRequest)),
      ),
    ),
  );

  routes.get("/screens-files/:id/links", async (c) => c.json(await listLinks(sql, c.get("caller"), fileId(c))));

  routes.post("/screens-files/:id/links", async (c) =>
    c.json(await linkScreens(sql, c.get("caller"), fileId(c), await body(c, LinkScreensBody))),
  );

  routes.get("/screens-files/:id/stickies", async (c) => c.json(await listStickies(sql, c.get("caller"), fileId(c))));

  routes.post("/screens-files/:id/stickies", async (c) =>
    c.json(await addSticky(sql, c.get("caller"), fileId(c), await body(c, WriteStickyBody)), 201),
  );

  routes.patch("/screens-files/:id/stickies/:sticky", async (c) =>
    c.json(await updateSticky(sql, c.get("caller"), fileId(c), stickyId(c), await body(c, UpdateStickyBody))),
  );

  routes.delete("/screens-files/:id/stickies/:sticky", async (c) => {
    await removeSticky(sql, c.get("caller"), fileId(c), stickyId(c));
    return c.json({ removed: true });
  });

  routes.get("/screens-files/:id/viewer/overview", async (c) =>
    c.json(await viewerOverview(sql, c.get("caller"), fileId(c))),
  );

  routes.get("/screens-files/:id/viewer/people", async (c) =>
    c.json({ people: await viewerPeople(sql, c.get("caller"), fileId(c)) }),
  );

  routes.get("/screens-files/:id/viewer/comments/:key", async (c) =>
    c.json({ comments: await viewerNotesOf(sql, c.get("caller"), fileId(c), screenKey(c)) }),
  );

  routes.get("/screens-files/:id/viewer/screens/:key/versions/:number/composed", async (c) =>
    c.json({ html: await composedScreen(sql, store, c.get("caller"), fileId(c), screenKey(c), versionNumber(c)) }),
  );

  for (const asset of ["html", "shot", "thumb"] as const) {
    routes.get(`/screens-files/:id/screens/:key/versions/:number/${asset}`, async (c) => {
      const blob =
        asset === "html"
          ? await readScreenAsset(sql, store, c.get("caller"), fileId(c), screenKey(c), versionNumber(c), asset)
          : await shots.asset(c.get("caller"), fileId(c), screenKey(c), versionNumber(c), asset);
      return new Response(blob.body, {
        status: 200,
        headers: {
          ...assetHeaders[asset],
          "content-length": String(blob.size),
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    });
  }

  routes.get("/screenbook-address/:product", async (c) => {
    const product = ScreenKey.safeParse(c.req.param("product"));
    const proposal = ScreenKey.optional().safeParse(c.req.query("proposal") || undefined);
    if (!product.success || !proposal.success) throw new DriveFailure("not_found", 404);
    return c.json(await screenbookAddress(sql, c.get("caller"), product.data, proposal.data ?? null));
  });

  return routes;
}
