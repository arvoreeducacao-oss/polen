import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { DriveClient } from "./client.ts";
import {
  mountScreensViewer,
  personCapabilities,
  screensViewerHead,
  screensViewerHostScripts,
  screensViewerHostStyles,
} from "./screens-viewer-host.ts";

const app = new Hono();
mountScreensViewer(app);
const get = (path: string, cookie = "") => app.request(path, cookie ? { headers: { cookie } } : {});

describe("the canvas viewer served from the canvas app's package", () => {
  it("opens the current viewer by default, on the file's bridge, with the Drive's home and head", async () => {
    const page = await get("/screens-viewer/?file=file_01");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    const html = await page.text();
    expect(html).toContain('<meta name="screenbook-base" content="/api/drive/screens-view/file_01">');
    expect(html).toMatch(/src="\/screens-viewer\/_beta\/app\.js\?v=[0-9a-f]+"/);
    expect(html).toContain('href="/drive" target="_top"');
    expect(html).toContain(screensViewerHead.trim().split("\n")[0]?.trim());
  });

  it("loads the Drive's host scripts in both viewers, before the viewer's own code", async () => {
    for (const cookie of ["", "screenbook_viewer=classic"]) {
      const html = await (await get("/screens-viewer/?file=file_01", cookie)).text();
      const viewerCode = html.search(/<script[^>]+src="\/screens-viewer\/(_beta\/)?app\.js/);
      for (const script of screensViewerHostScripts) {
        const at = html.indexOf(`<script src="/screens-viewer-host/${script}"></script>`);
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(viewerCode);
      }
    }
  });

  it("loads the Drive's theme after the viewer's own styles, in both viewers", async () => {
    for (const cookie of ["", "screenbook_viewer=classic"]) {
      const html = await (await get("/screens-viewer/?file=file_01", cookie)).text();
      const lastViewerStyle = html.lastIndexOf('rel="stylesheet" href="/screens-viewer/');
      expect(lastViewerStyle).toBeGreaterThan(-1);
      for (const style of screensViewerHostStyles) {
        expect(html.indexOf(`<link rel="stylesheet" href="/screens-viewer-host/${style}">`)).toBeGreaterThan(
          lastViewerStyle,
        );
      }
      expect(screensViewerHostScripts[0]).toBe("polen-theme.js");
    }
  });

  it("leaves the file menu empty until the file's own name arrives, in both viewers", async () => {
    for (const cookie of ["", "screenbook_viewer=classic"]) {
      const html = await (await get("/screens-viewer/?file=file_01", cookie)).text();
      expect(html).toContain('<span class="proj" id="project-name"></span>');
      expect(html).not.toMatch(/id="project-name">Screenbook/);
    }
  });

  it("asks for the first screen in a conversation, without the canvas app's own command, in both viewers", async () => {
    for (const cookie of ["", "screenbook_viewer=classic"]) {
      const headers: Record<string, string> = { "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" };
      if (cookie) headers.cookie = cookie;
      const html = await (await app.request("/screens-viewer/?file=file_01", { headers })).text();
      const card = html.slice(html.indexOf('id="empty"'), html.indexOf("</p>", html.indexOf('id="empty"')));
      expect(card).toContain("<h1>Nothing drawn yet.</h1>");
      expect(card).toContain("Peça a primeira tela ao Pólen numa conversa. Ela aparece aqui assim que for gravada.");
      expect(card).not.toContain("empty-logo");
      expect(card).not.toContain('<div class="eyebrow">Screenbook</div>');
      expect(html).not.toContain("/screenbook</code>");
    }
    const english = await (await get("/screens-viewer/?file=file_01")).text();
    expect(english).toContain("Ask Pólen for the first screen in a conversation.");
  });

  it("opens the classic viewer for someone who chose it", async () => {
    const html = await (await get("/screens-viewer/?file=file_01", "screenbook_viewer=classic")).text();
    expect(html).toContain('src="/screens-viewer/app.js"');
    expect(html).not.toContain("_beta");
  });

  it("serves the viewers' own files and nothing else", async () => {
    expect((await get("/screens-viewer/style.css")).headers.get("content-type")).toContain("text/css");
    expect((await get("/screens-viewer/_beta/v2.css")).status).toBe(200);
    expect((await get("/screens-viewer/../package.json")).status).toBe(404);
    expect((await get("/screens-viewer/?file=..%2Fapi")).status).toBe(404);
  });
});

describe("the person's capabilities on the file", () => {
  const fileId = "screens_file_01";
  const item = (access: { owner: boolean; role: "viewer" | "commenter" | "editor" | null }) => ({
    id: fileId,
    kind: "screens",
    title: "Storefront",
    parentId: null,
    ownerId: "person_owner_01",
    teamFolder: false,
    currentVersion: 1,
    access,
    starred: false,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    trashedAt: null,
  });

  const clientAnswering = (status: number, body: unknown) =>
    new DriveClient({
      baseUrl: "https://drive.example.com",
      sign: () => "signed",
      fetch: async () =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    });

  it("reads the person's role on the item and turns it into what the viewer may show", async () => {
    const answer = (access: Parameters<typeof item>[0]) =>
      personCapabilities(() => clientAnswering(200, item(access)))(fileId);
    expect(await answer({ owner: false, role: "commenter" })).toEqual(["comment"]);
    expect(await answer({ owner: false, role: "editor" })).toEqual(["edit", "comment"]);
    expect(await answer({ owner: true, role: null })).toEqual(["edit", "comment"]);
    expect(await answer({ owner: false, role: "viewer" })).toEqual([]);
  });

  it("shows nothing to change on a Screens file the company made read only, not even to its owner", async () => {
    const readOnly = { ...item({ owner: true, role: null }), readOnly: true };
    expect(await personCapabilities(() => clientAnswering(200, readOnly))(fileId)).toEqual([]);
  });

  it("shows nothing to change when the drive refuses, and leaves the viewer as it is when the drive is away", async () => {
    expect(await personCapabilities(() => clientAnswering(404, { error: "not_found" }))(fileId)).toEqual([]);
    expect(await personCapabilities(() => clientAnswering(502, { error: "unreachable" }))(fileId)).toBeNull();
    expect(await personCapabilities(() => null)(fileId)).toBeNull();
  });

  it("writes them into the viewer page", async () => {
    const hosted = new Hono();
    mountScreensViewer(hosted, async (file) => (file === "file_01" ? ["comment"] : null));
    const commenter = await (await hosted.request("/screens-viewer/?file=file_01")).text();
    expect(commenter).toContain('<meta name="screenbook-capabilities" content="comment">');
    const unknown = await (await hosted.request("/screens-viewer/?file=file_02")).text();
    expect(unknown).not.toContain("screenbook-capabilities");
  });
});
