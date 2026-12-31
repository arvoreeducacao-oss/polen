import { describe, expect, it } from "vitest";
import { DriveClient } from "./client.ts";
import { screensViewRoutes, withScreenBridges } from "./screens-view.ts";

const file = "file_northwind_01";
const proposal = "prop_checkout_01";

type Sent = { method: string; path: string; body: unknown };

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

const overview = {
  project: { name: "Orders app", sections: [{ id: "orders", name: "Orders" }] },
  screens: [
    {
      id: "cart",
      name: "Cart",
      section: "orders",
      versions: [
        { v: 1, proposal: null, at: "2026-11-01T10:00:00.000Z", by: "Ada", width: 1280, height: 800 },
        { v: 2, proposal: "checkout", at: "2026-11-02T10:00:00.000Z", by: "Ada", width: 375, height: 812 },
      ],
    },
  ],
  archived: [],
  proposals: [],
  notes: [{ id: "note_root_0001", item: proposal, screen: "cart" }],
};

const detail = (latest: number) => ({
  key: "cart",
  number: 1,
  name: "Cart",
  section: "orders",
  route: null,
  variantOf: null,
  replaces: null,
  officialVersion: 1,
  latestVersion: latest,
  bornIn: null,
  archived: null,
  updatedAt: "2026-11-02T10:00:00.000Z",
  versions: [
    {
      number: latest,
      proposalId: proposal,
      width: 375,
      height: 812,
      parts: {},
      hasShot: false,
      author: null,
      madeBy: { type: "person" },
      createdAt: "2026-11-02T10:00:00.000Z",
    },
  ],
});

const comment = (id: string) => ({
  id,
  parentId: null,
  author: null,
  body: "Bigger",
  version: 0,
  anchor: null,
  createdAt: "2026-11-02T10:00:00.000Z",
  deleted: false,
});

function viewer() {
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/drive/api", "") + url.search;
    const method = init?.method ?? "GET";
    const raw = init?.body;
    sent.push({
      method,
      path,
      body: typeof raw === "string" ? JSON.parse(raw) : raw instanceof Uint8Array ? "bytes" : null,
    });
    const json = (value: unknown, status = 200) => Response.json(value, { status });
    if (path === "/me") return json({ id: "person_ada_0001", email: "ada@northwind.example.com", name: "Ada" });
    if (path.startsWith("/blobs/") && method === "PUT") return json({ sha256: path.slice(7), size: 16 }, 201);
    if (path === `/screens-files/${file}/parts`) {
      return json({ parts: [{ name: "topbar", latest: 2, updatedAt: "2026-11-02T10:00:00.000Z" }] });
    }
    if (path === `/screens-files/${file}/part-usage`) {
      const row = {
        screen: "cart",
        number: 1,
        name: "Cart",
        version: 1,
        official: true,
        follows: false,
        shown: 1,
        latest: 2,
        outdated: true,
      };
      return json({ parts: { topbar: { usage: [row], screens: 1, following: 0, official: 1, outdated: 1 } } });
    }
    if (path === `/screens-files/${file}/parts/topbar/link`) return json({ part: "topbar", dryRun: true, screens: 2 });
    if (path === `/screens-files/${file}/screens/cart/parts/update`) return json({ screen: "cart", changed: [] });
    if (path === `/screens-files/${file}/viewer/people`) {
      return json({
        people: [
          { id: "person_ada_0001", login: "ada", name: "Ada", avatar: null },
          { id: "person_lin_0001", login: "lin", name: "Lin", avatar: null },
        ],
      });
    }
    if (path === `/items/${proposal}/comments/note_root_0001` && method === "PATCH") {
      return json({
        ...comment("note_root_0001"),
        mine: true,
        body: "Bigger, @lin",
        edited: "2026-11-03T10:00:00.000Z",
      });
    }
    if (path === `/items/${proposal}/comments/note_root_0001/images/0`) {
      return new Response(png, { headers: { "content-type": "application/octet-stream" } });
    }
    if (path === `/screens-files/${file}`) return json({ fileId: file, proposal: null });
    if (path === `/screens-files/${proposal}`) return json({ fileId: file, proposal: { key: "checkout" } });
    if (path === `/screens-files/${file}/viewer/overview`) return json(overview);
    if (path === `/screens-files/${file}/proposals`) {
      return json({
        proposals: [
          {
            id: proposal,
            key: "checkout",
            title: "Checkout",
            status: "draft",
            statusLabel: "draft",
            createdBy: null,
            createdAt: "2026-11-01T10:00:00.000Z",
            updatedAt: "2026-11-01T10:00:00.000Z",
            screens: 1,
            approved: 0,
          },
        ],
      });
    }
    if (path === `/screens-files/${file}/viewer/screens/cart/versions/2/composed`) {
      return json({ html: "<html><body><main data-el='cart'>Cart</main></body></html>" });
    }
    if (path === `/screens-files/${file}/screens/cart/versions/2/shot`) {
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
    }
    if (path === `/screens-files/${file}/screens/cart/versions/2/thumb`) {
      const webp = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ");
      return new Response(webp, { headers: { "content-type": "application/octet-stream" } });
    }
    if (path === `/screens-files/${file}/screens/cart/versions/1/html`) {
      return new Response("<main>v1</main>", { headers: { "content-type": "text/html" } });
    }
    if (path === `/items/${proposal}/comments` && method === "POST") return json(comment("note_new_00001"), 201);
    if (path === `/screens-files/${file}/viewer/comments/cart`) {
      return json({ comments: [{ id: "note_new_00001", screen: "cart", text: "Bigger" }] });
    }
    if (path === `/screens-files/${proposal}/approve`) return json({ proposal: { id: proposal } });
    if (path === `/screens-files/${proposal}/archive`) return json({ proposal: { id: proposal } });
    if (path === `/screens-files/${proposal}/reopen`) return json({ proposal: { id: proposal } });
    if (path === `/screens-files/${proposal}/restore`) return json({ proposal: { id: proposal } });
    if (path === `/screens-files/${proposal}/screens/cart/versions` && method === "POST") return json(detail(3), 201);
    return json({ error: "not_found" }, 404);
  };
  const client = new DriveClient({ baseUrl: "http://drive.test", sign: () => "signed", fetch: fetchImpl });
  const app = screensViewRoutes(() => client);
  const call = (method: string, path: string, body?: unknown, item = file) =>
    app.request(`http://engine.test/${item}/api${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  const look = (headers: Record<string, string>) => app.request(`http://engine.test/${file}/api/overview`, { headers });
  return { sent, call, look };
}

describe("the screens viewer over the Drive", () => {
  it("answers a repeated look at an unchanged overview without sending it again", async () => {
    const { look } = viewer();
    const first = await look({});
    const tag = first.headers.get("etag") ?? "";
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(tag).toMatch(/^"[0-9a-f]+"$/);

    for (const known of [tag, `W/${tag}`]) {
      const again = await look({ "if-none-match": known, "accept-encoding": "gzip" });
      expect(again.status).toBe(304);
      expect(await again.text()).toBe("");
      expect(again.headers.get("cache-control")).toBe("private, no-cache");
    }

    const stale = await look({ "if-none-match": '"another"' });
    expect(stale.status).toBe(200);
    expect(((await stale.json()) as typeof overview).project.name).toBe("Orders app");
  });

  it("sends the overview compressed to who accepts it", async () => {
    const { look } = viewer();
    const packed = await look({ "accept-encoding": "gzip, br" });
    expect(packed.headers.get("content-encoding")).toBe("gzip");
    expect(packed.headers.get("vary")).toContain("Accept-Encoding");
    const opened = new Response(packed.body?.pipeThrough(new DecompressionStream("gzip")));
    expect(((await opened.json()) as typeof overview).project.name).toBe("Orders app");
  });

  it("names the person, relays the overview and serves screens sandboxed with the bridges", async () => {
    const { call } = viewer();
    expect(await (await call("GET", "/me")).json()).toEqual({
      auth: true,
      user: { login: "ada", name: "Ada", avatar: "/api/drive/people/person_ada_0001/drawing" },
      ai: true,
    });
    expect(((await (await call("GET", "/overview")).json()) as typeof overview).project.name).toBe("Orders app");
    expect(await (await call("GET", "/focus")).json()).toEqual({ proposal: null });

    const screen = await call("GET", "/screens/cart/v2.html");
    expect(screen.headers.get("content-security-policy")).toBe("sandbox allow-scripts");
    expect(await screen.text()).toMatch(/<script>[\s\S]*data-el[\s\S]*<\/script><\/body>/);

    const shot = await call("GET", "/screens/cart/v2.png");
    expect(shot.headers.get("content-type")).toBe("image/png");
    expect(shot.headers.get("cache-control")).toContain("immutable");
    const thumb = await call("GET", "/screens/cart/v2.thumb.webp");
    expect(thumb.headers.get("content-type")).toBe("image/webp");
    expect((await call("GET", "/screens/cart/v1.source")).headers.get("content-type")).toContain("text/plain");
    expect((await call("GET", "/screens/cart/v2.exe")).status).toBe(404);
  });

  it("pins a comment to the item that drew the version, and replies in the parent's item", async () => {
    const { call, sent } = viewer();
    const added = await call("POST", "/comments", { screen: "cart", version: 2, el: "cart", text: "Bigger" });
    expect(added.status).toBe(201);
    expect(await added.json()).toMatchObject({ id: "note_new_00001", screen: "cart" });
    expect(sent.find((entry) => entry.method === "POST")).toEqual({
      method: "POST",
      path: `/items/${proposal}/comments`,
      body: { body: "Bigger", parentId: null, screen: { screen: "cart", version: 2, els: ["cart"] } },
    });

    await call("POST", "/comments", { screen: "cart", version: 2, text: "Done", replyTo: "note_root_0001" });
    expect(sent.filter((entry) => entry.method === "POST").at(-1)?.body).toEqual({
      body: "Done",
      parentId: "note_root_0001",
    });

    const pictures = await call("POST", "/comments", { screen: "cart", version: 2, text: "Look", images: ["eA=="] });
    expect(pictures.status).toBe(400);
    expect(await pictures.json()).toEqual({ error: "invalid" });

    const withImage = await call("POST", "/comments", {
      screen: "cart",
      version: 2,
      text: "Like this, @lin and @nobody",
      images: [Buffer.from(png).toString("base64")],
    });
    expect(withImage.status).toBe(201);
    expect(sent.find((entry) => entry.method === "PUT")?.path).toMatch(/^\/blobs\/[a-f0-9]{64}$/);
    expect(sent.filter((entry) => entry.method === "POST").at(-1)?.body).toMatchObject({
      body: "Like this, @lin and @nobody",
      images: [{ size: 16, mediaType: "image/png" }],
      mentions: ["person_lin_0001"],
    });

    const edited = await call("PATCH", "/comments/note_root_0001", { text: "Bigger, @lin" });
    expect(await edited.json()).toEqual({
      id: "note_root_0001",
      text: "Bigger, @lin",
      edited: "2026-11-03T10:00:00.000Z",
    });
    expect(sent.at(-1)).toMatchObject({
      method: "PATCH",
      path: `/items/${proposal}/comments/note_root_0001`,
      body: { body: "Bigger, @lin", mentions: ["person_lin_0001"] },
    });

    const attachment = await call("GET", "/attachments/cart/note_root_0001-0.png");
    expect(attachment.headers.get("content-type")).toBe("image/png");
    expect(attachment.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await call("GET", "/attachments/other/note_root_0001-0.png")).status).toBe(404);
    expect((await call("GET", "/attachments/cart/..%2Fsecret-0.png")).status).toBe(404);
  });

  it("approves by proposal key and draws a new version where the edited one lives", async () => {
    const { call, sent } = viewer();
    expect((await call("POST", "/proposals/checkout/approve", { screen: "cart" })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${proposal}/approve`, body: { screen: "cart" } });

    const edited = await call("POST", "/screens/cart/edit", { version: 2, html: "<main>v3</main>" });
    expect(edited.status).toBe(201);
    expect(await edited.json()).toEqual({ screen: "cart", version: 3, proposal: "checkout", width: 375, height: 812 });
    expect(sent.at(-1)).toMatchObject({
      path: `/screens-files/${proposal}/screens/cart/versions`,
      body: { html: "<main>v3</main>", width: 375, height: 812 },
    });

    expect((await call("POST", "/proposals/checkout/archive", {}, proposal)).status).toBe(200);
    expect(sent.filter((entry) => entry.method === "GET").map((entry) => entry.path)).toContain(
      `/screens-files/${proposal}`,
    );
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${proposal}/archive` });
    expect((await call("POST", "/proposals/checkout/reopen", { by: "Ada", screen: "cart" })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${proposal}/reopen`, body: { screen: "cart" } });
    expect((await call("POST", "/proposals/checkout/restore", {})).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${proposal}/restore`, body: {} });
    expect((await call("POST", "/proposals/checkout/share", {})).status).toBe(400);
    expect((await call("GET", "/boards/main")).status).toBe(404);
  });

  it("counts where each part is used, and updates, keeps and links through the Drive", async () => {
    const { call, sent } = viewer();
    expect(await (await call("GET", "/components")).json()).toEqual([
      expect.objectContaining({ id: "topbar", version: 2, screens: 1, official: 1, outdated: 1 }),
    ]);
    expect((await call("POST", "/components/topbar/link", { dryRun: true, by: "Ada" })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${file}/parts/topbar/link`, body: { dryRun: true } });
    expect((await call("POST", "/screens/cart/parts/update", { by: "Ada" })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ path: `/screens-files/${file}/screens/cart/parts/update`, body: {} });
    expect((await call("POST", "/screens/cart/parts/rewrite", {})).status).toBe(404);
  });

  it("adds the bridges even when the screen has no body tag", async () => {
    expect(await withScreenBridges("<main>Bare</main>")).toMatch(/^<main>Bare<\/main><script>/);
  });
});
