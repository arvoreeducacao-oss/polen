import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DocumentContent,
  driveSlackAccessPath,
  driveSlackPreviewImagePath,
  driveSlackPreviewImageUpstreamPath,
  type DriveItem,
  type DrivePagePublished,
} from "@polen/shared";
import { documentJsonFromMarkdown } from "./meeting-content.ts";
import type { RenderRequest, ScreenRenderer } from "./screen-render.ts";
import { SlackPreviewImages, documentPreviewHtml, htmlPreviewHtml } from "./slack-preview-image.ts";
import { blobRefOf, openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

const renders: RenderRequest[] = [];
const renderer: ScreenRenderer = {
  render: async (request) => {
    renders.push(request);
    return { png: new TextEncoder().encode(`png of ${renders.length}`), thumb: new Uint8Array([2]), fontsMissing: [] };
  },
  thumbnail: async () => new Uint8Array([2]),
  inspect: async () => ({}),
  close: async () => {},
};

let drive: TestDrive;
const email = (who: string) => `${who}@northwind.example.com`;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"], { renderer });
  for (const who of ["ada", "grace", "lin"]) await drive.personId(who);
});

afterAll(async () => {
  await drive.close();
});

async function nativeDocument(title: string, markdown: string): Promise<DriveItem> {
  const bytes = new TextEncoder().encode(documentJsonFromMarkdown(markdown));
  const content = blobRefOf(bytes, "document.json", "application/json");
  await drive.upload("ada", content.sha256, bytes);
  return (
    await drive.call("ada", "POST", "/items", {
      title,
      parentId: null,
      manifest: { kind: "artifact", artifactKind: "document", language: null, content },
    })
  ).json as DriveItem;
}

async function ask(itemId: string, members: string[]): Promise<Record<string, unknown>> {
  return (await drive.fromOrg(driveSlackAccessPath, { itemId, sharerEmail: email("ada"), memberEmails: members })).json;
}

function upstreamOf(image: string): string {
  const url = new URL(image);
  expect(url.origin).toBe(testPublicUrl);
  expect(url.pathname).toBe(driveSlackPreviewImagePath);
  return `${driveSlackPreviewImageUpstreamPath}${url.search}`;
}

describe("Slack preview image", () => {
  it("adds an image of the top of the page's document only when everyone in the channel can open it", async () => {
    const doc = await nativeDocument(
      "Hiring notes",
      "# Hiring notes\n\nWe open two roles in March.\n\n## Roles\n\n- Designer",
    );
    const published = await drive.call("ada", "POST", "/pages/publish", {
      folderId: null,
      tab: "document",
      title: "Hiring notes",
      link: { url: `${testPublicUrl}/drive/i/${doc.id}`, title: "Hiring notes" },
    });
    const page = (published.json as unknown as DrivePagePublished).item;
    expect(await ask(page.id, [email("grace")])).not.toHaveProperty("image");
    for (const id of [page.id, doc.id]) {
      await drive.call("ada", "PUT", `/items/${id}/grants`, {
        principal: { kind: "person", id: await drive.personId("grace") },
        role: "viewer",
      });
    }
    const answer = await ask(page.id, [email("grace")]);
    expect(typeof answer.image).toBe("string");
    const path = upstreamOf(answer.image as string);

    const first = await drive.raw(path);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/png");
    expect(first.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(new TextDecoder().decode(await first.arrayBuffer())).toBe("png of 1");
    expect(renders[0]).toMatchObject({ width: 800, height: 420 });
    expect(renders[0]?.html).toContain("<h1>Hiring notes</h1><p>We open two roles in March.</p><h2>Roles</h2>");
    expect(renders[0]?.html).toContain(
      '@font-face{font-family:"Figtree";font-style:normal;font-weight:300 900;src:url(data:font/woff2;base64,',
    );
    expect((await drive.raw(path)).status).toBe(200);
    expect(renders).toHaveLength(1);
  });

  it("refuses a missing, changed or expired token", async () => {
    expect((await drive.raw(driveSlackPreviewImageUpstreamPath)).status).toBe(404);
    expect((await drive.raw(`${driveSlackPreviewImageUpstreamPath}?t=abc.def`)).status).toBe(404);
    const doc = await nativeDocument("Budget", "# Budget\n\nNumbers for the quarter.");
    const key = randomBytes(32);
    const imagesAt = (now: number) =>
      new SlackPreviewImages({
        sql: drive.database,
        blobs: drive.blobs,
        renderer,
        key,
        publicUrl: testPublicUrl,
        now: () => now,
      });
    const day = 24 * 60 * 60_000;
    const token = new URL(imagesAt(0).urlFor({ itemId: doc.id, version: 1 })).searchParams.get("t") ?? "";
    expect(imagesAt(29 * day).verify(token)).toMatchObject({ i: doc.id, v: 1 });
    expect(imagesAt(31 * day).verify(token)).toBeNull();
    expect(imagesAt(0).verify(`${token}x`)).toBeNull();
    const signature = token.split(".")[1] ?? "";
    const forged = Buffer.from(JSON.stringify({ i: "other_item", v: 1, e: 9_999_999_999 })).toString("base64url");
    expect(imagesAt(0).verify(`${forged}.${signature}`)).toBeNull();
    const otherKey = new SlackPreviewImages({
      sql: drive.database,
      blobs: drive.blobs,
      renderer,
      key: randomBytes(32),
      publicUrl: testPublicUrl,
      now: () => 0,
    });
    expect(otherKey.verify(token)).toBeNull();
  });

  it("draws in the document's own font on the dark page, with a font the render service has behind it", () => {
    const content = DocumentContent.parse(JSON.parse(documentJsonFromMarkdown("Plain text")));
    const html = documentPreviewHtml("Notes", content, '@font-face{font-family:"Figtree"}');
    expect(html).toContain('@font-face{font-family:"Figtree"}');
    expect(html).toContain('font:19px/1.5 Figtree,"Liberation Sans",Arial,Helvetica,sans-serif;');
    expect(html).toContain("html,body{margin:0;background:#1c1b18;}");
    expect(html).not.toContain("system-ui");
  });

  it("escapes the document text and starts with the title when the document has no heading", () => {
    const content = DocumentContent.parse(JSON.parse(documentJsonFromMarkdown("Plain <b>text</b> & more")));
    const html = documentPreviewHtml("Q3 <plan>", content);
    expect(html).toContain("<h1>Q3 &lt;plan&gt;</h1><p>Plain &lt;b&gt;text&lt;/b&gt; &amp; more</p>");
  });

  it("draws an HTML document from its text only, never from its markup", () => {
    const html = htmlPreviewHtml(
      "Launch",
      `<html><head><title>x</title></head><body><script>fetch("https://internal.northwind.example.com")</script>
       <img src="https://internal.northwind.example.com/a.png"><h1 onclick="x()">Launch <em>plan</em></h1>
       <!-- <p>Draft</p> --><p style="background:url(https://internal.northwind.example.com/b)">Ships in <b>May</b> &amp; June.</p>
       <ul><li>Web</li></ul></body></html>`,
    );
    expect(html).toContain('<h1>Launch plan</h1><p>Ships in May &amp; June.</p><p class="item">Web</p>');
    expect(html).not.toContain("internal.northwind");
    expect(html).not.toContain("Draft");
    expect(html).not.toContain("<script");
  });
});
