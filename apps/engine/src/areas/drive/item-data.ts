import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { ArtifactDataEntry, ArtifactDataKey, DriveId, type ArtifactDataValue } from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import type { ArtifactDataStore, WriteArtifactDataResult } from "../work/artifacts/data.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import type { DriveLinks } from "./links.ts";

export const driveItemDataPrefix = "drive:";
const maxLinkedArtifacts = 20;
const maxDataBodyBytes = 256 * 1024;

const DataParams = z.object({ id: DriveId, key: ArtifactDataKey });

export class DriveItemData {
  private readonly data: ArtifactDataStore;
  private readonly links: DriveLinks;
  private readonly artifacts: Pick<ArtifactRepository, "get">;

  constructor(options: { data: ArtifactDataStore; links: DriveLinks; artifacts: Pick<ArtifactRepository, "get"> }) {
    this.data = options.data;
    this.links = options.links;
    this.artifacts = options.artifacts;
  }

  async ownerOf(itemId: string): Promise<string> {
    for (const link of await this.links.forItem("artifact", itemId, maxLinkedArtifacts)) {
      if (await this.artifacts.get(link.localId)) return link.localId;
    }
    return `${driveItemDataPrefix}${itemId}`;
  }

  async read(itemId: string, key: string): Promise<ArtifactDataValue | undefined> {
    return this.data.read(await this.ownerOf(itemId), key);
  }

  async write(itemId: string, key: string, value: ArtifactDataValue): Promise<WriteArtifactDataResult> {
    return this.data.write(await this.ownerOf(itemId), key, value);
  }

  async remove(itemId: string, key: string): Promise<void> {
    await this.data.remove(await this.ownerOf(itemId), key);
  }
}

function params(c: Context) {
  return DataParams.safeParse(c.req.param());
}

export function itemDataRoutes(data: DriveItemData): Hono {
  const app = new Hono();
  const limit = bodyLimit({ maxSize: maxDataBodyBytes, onError: (c) => c.json({ error: "too_large" }, 413) });

  app.get("/items/:id/data/:key", async (c) => {
    const parsed = params(c);
    if (!parsed.success) return c.json({ error: "invalid_key" }, 400);
    const value = await data.read(parsed.data.id, parsed.data.key);
    if (value === undefined) return c.json({ error: "not_found" }, 404);
    return c.json({ value });
  });

  app.put("/items/:id/data/:key", limit, async (c) => {
    const parsed = params(c);
    if (!parsed.success) return c.json({ error: "invalid_key" }, 400);
    const body = await parseJson(c, ArtifactDataEntry);
    const written = await data.write(parsed.data.id, parsed.data.key, body.value);
    return written.ok ? c.body(null, 204) : c.json({ error: written.reason }, 413);
  });

  app.delete("/items/:id/data/:key", async (c) => {
    const parsed = params(c);
    if (!parsed.success) return c.json({ error: "invalid_key" }, 400);
    await data.remove(parsed.data.id, parsed.data.key);
    return c.body(null, 204);
  });

  return app;
}
