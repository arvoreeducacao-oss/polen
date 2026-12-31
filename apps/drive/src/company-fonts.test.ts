import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { deviceHeader } from "@polen/identity/device";
import type { Database } from "@polen/service";
import { OrgCompanyFonts } from "./company-fonts.ts";
import { openTestDatabase } from "./test-database.ts";

const sha256 = "a".repeat(64);
const font = { family: "Northwind Sans", weight: "700", style: "normal", skillId: "skl-brand00", sha256 };
const driveId = "drive-iara00";
const orgId = "per-iara00";
const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

async function people(): Promise<Database> {
  const database = await openTestDatabase();
  databases.push(database);
  await database.query(
    `INSERT INTO people (id, email, name, org_id) VALUES
       ($1, 'iara@northwind.example.com', 'Iara', $2),
       ('drive-bruno0', 'bruno@northwind.example.com', 'Bruno', NULL)`,
    [driveId, orgId],
  );
  return database;
}

function fakeOrg(fonts: unknown[] = [font]) {
  const asked: string[] = [];
  const orgFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    asked.push(path);
    if (!new Headers(init?.headers).get(deviceHeader)) return new Response(null, { status: 401 });
    if (path === `/org/internal/fonts/${orgId}`) return Response.json({ fonts });
    if (path === `/org/internal/fonts/${orgId}/files/skl-brand00/${sha256}`) {
      return new Response(new Uint8Array([119, 79, 70, 50]));
    }
    return new Response(null, { status: 404 });
  }) as typeof globalThis.fetch;
  return { asked, fetch: orgFetch };
}

describe("company fonts in the Drive picture", () => {
  it("asks by the id the company service knows the person by, and embeds the faces a frame names once per file", async () => {
    const org = fakeOrg();
    const fonts = new OrgCompanyFonts({
      sql: await people(),
      orgUrl: "http://org.test",
      orgKey: randomBytes(32),
      fetch: org.fetch,
    });
    const css = await fonts.css(driveId, 'h1 { font-family: "northwind sans", serif; }');
    expect(css).toEqual({
      css: '@font-face{font-family:"Northwind Sans";font-style:normal;font-weight:700;src:url(data:application/octet-stream;base64,d09GMg==)}',
      families: ["Northwind Sans"],
    });
    expect(await fonts.css(driveId, "h1 { font-family: Northwind Sans }")).toEqual(css);
    expect(org.asked).toEqual([
      `/org/internal/fonts/${orgId}`,
      `/org/internal/fonts/${orgId}/files/skl-brand00/${sha256}`,
    ]);
  });

  it("adds nothing when the frame names no company font or the company service is away", async () => {
    const sql = await people();
    const org = fakeOrg();
    const fonts = new OrgCompanyFonts({ sql, orgUrl: "http://org.test", orgKey: randomBytes(32), fetch: org.fetch });
    expect(await fonts.css(driveId, "h1 { font-family: Inter }")).toEqual({ css: "", families: [] });
    const away = new OrgCompanyFonts({
      sql,
      orgUrl: "http://org.test",
      orgKey: randomBytes(32),
      fetch: (async () => {
        throw new Error("offline");
      }) as typeof fetch,
    });
    expect(await away.css(driveId, "h1 { font-family: Northwind Sans }")).toEqual({ css: "", families: [] });
  });

  it("asks nothing for a person the company service does not know", async () => {
    const org = fakeOrg();
    const fonts = new OrgCompanyFonts({
      sql: await people(),
      orgUrl: "http://org.test",
      orgKey: randomBytes(32),
      fetch: org.fetch,
    });
    for (const id of ["drive-bruno0", "drive-nobody"]) {
      expect(await fonts.css(id, "h1 { font-family: Northwind Sans }")).toEqual({ css: "", families: [] });
    }
    expect(org.asked).toEqual([]);
  });
});
