import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.ts";
import { fileResponseHeaders } from "../http/file-headers.ts";
import { fileRoutes } from "./routes.ts";
import { FileService } from "./service.ts";

const closers: (() => void)[] = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
});

async function setup() {
  const database = await openDatabase({ memory: true });
  closers.push(() => database.close());
  const service = new FileService({ db: database.db, dataDir: mkdtempSync(join(tmpdir(), "polen-file-routes-")) });
  return { service, app: fileRoutes(service) };
}

const scriptedSvg =
  '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/api/me").then((r) => r.text()).then(alert)</script><circle r="4"/></svg>';

describe("serving stored files", () => {
  it("never lets an SVG with a script run on the app's origin", async () => {
    const { service, app } = await setup();
    const svg = await service.save({
      name: "logo.svg",
      mime: "image/svg+xml",
      bytes: new TextEncoder().encode(scriptedSvg),
    });
    const response = await app.request(`/${svg.id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; /);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy.split(";").map((part) => part.trim())).toContain("sandbox");
    expect(policy).not.toContain("allow-scripts");
    expect(policy).toContain("default-src 'none'");
  });

  it("shows raster images inline and sends everything else as a download the browser cannot sniff", async () => {
    const { service, app } = await setup();
    const png = await service.save({ name: "map.png", mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71]) });
    const page = await service.save({
      name: "notes.html",
      mime: "text/html",
      bytes: new TextEncoder().encode("<script>alert(1)</script>"),
    });
    const shown = await app.request(`/${png.id}`);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("content-disposition")).toMatch(/^inline; /);
    expect(shown.headers.get("content-security-policy")).toContain("sandbox");
    const downloaded = await app.request(`/${page.id}`);
    expect(downloaded.headers.get("content-type")).toBe("application/octet-stream");
    expect(downloaded.headers.get("content-disposition")).toMatch(/^attachment; /);
    expect(downloaded.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("keeps the file name readable and safe in the header", () => {
    const headers = fileResponseHeaders({ mime: "application/pdf", name: 'Plano "Q3" — Northwind.pdf' });
    expect(headers["content-disposition"]).toBe(
      `attachment; filename="Plano _Q3_ _ Northwind.pdf"; filename*=UTF-8''${encodeURIComponent('Plano "Q3" — Northwind.pdf')}`,
    );
  });

  it("gives each kind of attachment the first lines or cells for its cover", async () => {
    const { service, app } = await setup();
    const cover = async (name: string, mime: string, text: string) => {
      const file = await service.save({ name, mime, bytes: new TextEncoder().encode(text) });
      return (await (await app.request(`/${file.id}/cover`)).json()) as unknown;
    };
    expect(await cover("notes.md", "text/markdown", "# Plan\n\n  Ship the harbor map  \n")).toEqual({
      cover: { lines: ["# Plan", "Ship the harbor map"], rows: [] },
    });
    expect(await cover("orders.csv", "text/csv", 'region,orders\n"North, by the sea",120\n')).toEqual({
      cover: {
        lines: [],
        rows: [
          ["region", "orders"],
          ["North, by the sea", "120"],
        ],
      },
    });
    expect(await cover("photo.png", "image/png", "x")).toEqual({ cover: { lines: [], rows: [] } });
    expect((await app.request("/file_missing/cover")).status).toBe(404);
  });
});
