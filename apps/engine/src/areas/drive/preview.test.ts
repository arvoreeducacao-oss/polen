import { createHash } from "node:crypto";
import { pagePassageMarksType, type DrivePageContent } from "@polen/shared";
import { afterEach, describe, expect, it } from "vitest";
import { PreviewSigner } from "../work/artifacts/preview-token.ts";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveLinks } from "./links.ts";
import { drivePreviewRoutes } from "./preview.ts";
import { driveRoutes } from "./routes.ts";
import { fakeDrive } from "./test-drive.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const page = new TextEncoder().encode("<h1>Seat forecast</h1><script>document.title = 'ran'</script>");
const pageRef = {
  sha256: createHash("sha256").update(page).digest("hex"),
  size: page.byteLength,
  mediaType: "text/html",
  name: "seat-forecast.html",
};

async function setup(now = () => Date.now()) {
  current = await testEngine();
  const drive = fakeDrive();
  const previews = new PreviewSigner({ lifetimeMs: 60_000, now });
  const routes = driveRoutes(drive.client, {
    links: new DriveLinks(current.engine.database.db),
    saver: null,
    previews,
  });
  const preview = drivePreviewRoutes({ client: drive.client, signer: previews });
  drive.share(
    {
      id: "item_shared_10",
      kind: "artifact",
      title: "Seat forecast",
      manifest: { kind: "artifact", artifactKind: "html", language: null, content: pageRef },
    },
    [page],
  );
  const previewUrl = async (itemId = "item_shared_10") => {
    const response = await routes.request(`/items/${itemId}/versions/1/preview-url?theme=dark`);
    return { status: response.status, body: (await response.json()) as { url?: string; error?: string } };
  };
  const open = (url: string) => preview.request(url.replace("/api/drive-preview", ""));
  return { drive, previewUrl, open, routes };
}

describe("Drive artifact previews", () => {
  it("serves a signed preview inside a sandbox with no network", async () => {
    const { previewUrl, open } = await setup();
    const { status, body } = await previewUrl();
    expect(status).toBe(200);
    expect(body.url).toMatch(/^\/api\/drive-preview\/item_shared_10\/1\?exp=\d+&sig=[\w-]+&theme=dark$/);
    const response = await open(body.url ?? "");
    expect(response.status).toBe(200);
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("sandbox allow-scripts allow-forms allow-modals allow-downloads");
    expect(policy).not.toContain("allow-popups");
    expect(policy).not.toContain("allow-downloads-without-user-activation");
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).not.toContain("allow-top-navigation");
    expect(body).toMatchObject({ links: false });
    expect(policy).toContain("connect-src 'none'");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await response.text();
    expect(html).toContain("<h1>Seat forecast</h1>");
    expect(html.indexOf('window, "polen"')).toBeGreaterThan(-1);
    expect(html.indexOf('window, "polen"')).toBeLessThan(html.indexOf("<h1>Seat forecast</h1>"));
    expect(html).toContain("storage.shared.get");
    expect(html).not.toContain("connectors.call");
    expect(html).toContain(pagePassageMarksType);
    expect(html).not.toContain("noopener,noreferrer");
  });

  it("lets an artifact published by an admin open links, and only that artifact", async () => {
    const { drive, previewUrl, open } = await setup();
    drive.share(
      {
        id: "item_admin_10",
        kind: "artifact",
        title: "Seat forecast",
        manifest: { kind: "artifact", artifactKind: "html", language: null, content: pageRef },
        adminAuthorIds: ["person_00002"],
      },
      [page],
    );
    const admin = await previewUrl("item_admin_10");
    expect(admin.body).toMatchObject({ links: true });
    const response = await open(admin.body.url ?? "");
    const policy = response.headers.get("content-security-policy") ?? "";
    expect(policy).toContain(
      "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox",
    );
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).not.toContain("allow-top-navigation");
    const html = await response.text();
    expect(html.indexOf("noopener,noreferrer")).toBeGreaterThan(-1);
    expect(html.indexOf("noopener,noreferrer")).toBeLessThan(html.indexOf('window, "polen"'));
    const member = await previewUrl("item_shared_10");
    expect(member.body).toMatchObject({ links: false });
    expect((await open(member.body.url ?? "")).headers.get("content-security-policy")).not.toContain("allow-popups");
  });

  it("ignores anything in the request that claims the author is an admin", async () => {
    const { previewUrl, open } = await setup();
    const { body } = await previewUrl();
    const forged = await open(`${body.url}&links=1&admin=1&sandbox=allow-popups`);
    expect(forged.headers.get("content-security-policy")).not.toContain("allow-popups");
  });

  it("gives no bridge to an artifact that runs no code", async () => {
    const { drive, open, routes } = await setup();
    const note = new TextEncoder().encode("# Seat forecast");
    drive.share(
      {
        id: "item_shared_12",
        kind: "artifact",
        title: "Seat forecast notes",
        manifest: {
          kind: "artifact",
          artifactKind: "markdown",
          language: null,
          content: { ...pageRef, sha256: createHash("sha256").update(note).digest("hex"), size: note.byteLength },
        },
      },
      [note],
    );
    const link = (await (await routes.request("/items/item_shared_12/versions/1/preview-url")).json()) as {
      url: string;
    };
    const html = await (await open(link.url)).text();
    expect(html).not.toContain('window, "polen"');
  });

  it("refuses a link after a minute, or with a changed signature or version", async () => {
    let clock = Date.parse("2026-11-25T12:00:00.000Z");
    const { previewUrl, open } = await setup(() => clock);
    const url = (await previewUrl()).body.url ?? "";
    expect((await open(url.replace(/sig=[\w-]+/, "sig=forged"))).status).toBe(403);
    expect((await open(url.replace("/item_shared_10/1?", "/item_shared_10/2?"))).status).toBe(403);
    clock += 61_000;
    expect((await open(url)).status).toBe(403);
  });

  it("gives no preview link for items that are not artifacts", async () => {
    const { drive, previewUrl } = await setup();
    drive.share(
      {
        id: "item_shared_11",
        kind: "file",
        title: "seat-forecast.html",
        manifest: { kind: "file", blob: pageRef },
      },
      [page],
    );
    expect(await previewUrl("item_shared_11")).toEqual({ status: 404, body: { error: "not_found" } });
  });
});

describe("Drive page previews", () => {
  const plan = new TextEncoder().encode("<h1>Rollout plan</h1>");
  const planRef = {
    sha256: createHash("sha256").update(plan).digest("hex"),
    size: plan.byteLength,
    mediaType: "text/html;charset=utf-8",
    name: "plan.html",
  };
  const entry = (number: number, content: DrivePageContent) => ({
    number,
    itemVersion: number,
    content,
    label: null,
    authorId: "person_00002",
    createdAt: "2026-11-25T12:00:00.000Z",
  });

  async function sharePage() {
    const context = await setup();
    context.drive.share(
      {
        id: "item_page_01",
        kind: "page",
        title: "Rollout",
        manifest: {
          kind: "page",
          tabs: {
            document: [entry(1, { type: "html", blob: pageRef }), entry(2, { type: "html", blob: planRef })],
            screens: [entry(1, { type: "link", url: "https://screens.northwind.example.com/p/7", title: "Screens" })],
          },
        },
      },
      [page, plan],
    );
    return context;
  }

  it("serves the chosen version of a tab in the same sandbox, with the passage script and no storage bridge", async () => {
    const { routes, open } = await sharePage();
    const response = await routes.request("/items/item_page_01/versions/1/preview-url?theme=dark&tab=document&entry=2");
    const body = (await response.json()) as { url: string };
    expect(body.url).toMatch(/tab=document&entry=2$/);
    const served = await open(body.url);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toContain("connect-src 'none'");
    expect(served.headers.get("content-security-policy")).not.toContain("allow-popups");
    expect(body).toMatchObject({ links: false });
    const html = await served.text();
    expect(html).toContain("<h1>Rollout plan</h1>");
    expect(html).not.toContain("noopener,noreferrer");
    expect(html).not.toContain('window, "polen"');
    expect(html.indexOf(pagePassageMarksType)).toBeGreaterThan(-1);
    expect(html.indexOf(pagePassageMarksType)).toBeLessThan(html.indexOf("<h1>Rollout plan</h1>"));
    const first = (await (
      await routes.request("/items/item_page_01/versions/1/preview-url?tab=document&entry=1")
    ).json()) as { url: string };
    expect(await (await open(first.url)).text()).toContain("<h1>Seat forecast</h1>");
  });

  it("lets the entry published by an admin open links, and not another entry by someone else", async () => {
    const context = await setup();
    const byAdmin = { ...entry(1, { type: "html", blob: pageRef }), authorId: "person_admin_1" };
    const byMember = { ...entry(2, { type: "html", blob: planRef }), authorId: "person_member_1" };
    context.drive.share(
      {
        id: "item_page_02",
        kind: "page",
        title: "Rollout",
        manifest: { kind: "page", tabs: { document: [byAdmin, byMember] } },
        adminAuthorIds: ["person_admin_1"],
      },
      [page, plan],
    );
    const urlFor = async (number: number) =>
      (await (
        await context.routes.request(`/items/item_page_02/versions/1/preview-url?tab=document&entry=${number}`)
      ).json()) as { url: string; links: boolean };
    const admin = await urlFor(1);
    const member = await urlFor(2);
    expect(admin.links).toBe(true);
    expect(member.links).toBe(false);
    const adminPolicy = (await context.open(admin.url)).headers.get("content-security-policy") ?? "";
    expect(adminPolicy).toContain("allow-popups allow-popups-to-escape-sandbox");
    expect(adminPolicy).not.toContain("allow-same-origin");
    expect(adminPolicy).not.toContain("allow-top-navigation");
    const adminHtml = await (await context.open(admin.url)).text();
    expect(adminHtml).toContain("noopener,noreferrer");
    expect(adminHtml).toContain(pagePassageMarksType);
    const memberServed = await context.open(member.url);
    expect(memberServed.headers.get("content-security-policy")).not.toContain("allow-popups");
    expect(await memberServed.text()).not.toContain("noopener,noreferrer");
  });

  it("gives no preview for a link, a missing version or a page without a tab", async () => {
    const { routes, open } = await sharePage();
    const status = async (query: string) =>
      (await routes.request(`/items/item_page_01/versions/1/preview-url${query}`)).status;
    expect(await status("?tab=screens&entry=1")).toBe(404);
    expect(await status("?tab=document&entry=9")).toBe(404);
    expect(await status("?tab=plan&entry=1")).toBe(404);
    expect(await status("")).toBe(404);
    const good = (await (
      await routes.request("/items/item_page_01/versions/1/preview-url?tab=document&entry=1")
    ).json()) as { url: string };
    expect((await open(good.url.replace("entry=1", "entry=9"))).status).toBe(404);
  });
});
