import { afterEach, describe, expect, it } from "vitest";
import { testEngine, type TestEngine } from "../work/test/engine.ts";
import { DriveClient } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const question = {
  id: "comment_q3_0001",
  parentId: null,
  author: { id: "person_bruno_01", name: "Bruno Sato", email: "bruno@northwind.example.com" },
  body: "Did these teams use the free trial first?",
  version: 2,
  anchor: { messageId: "m2", quote: "teams of 1 to 3 seats" },
  createdAt: "2026-11-25T12:00:00.000Z",
  deleted: false,
  mine: false,
};

async function setup(drift = false) {
  current = await testEngine();
  const seen: { method: string; path: string; body: string }[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      seen.push({ method, path: url.pathname, body: typeof init?.body === "string" ? init.body : "" });
      const base = "/drive/api/items/item_churn_q3/comments";
      if (url.pathname === base && method === "GET") {
        return Response.json({ comments: drift ? [{ ...question, body: 7 }] : [question], canComment: true });
      }
      if (url.pathname === base && method === "POST") {
        return Response.json(
          { ...question, id: "comment_q3_0002", parentId: question.id, anchor: null, mine: true, body: "Yes, 72%." },
          { status: 201 },
        );
      }
      if (url.pathname === `${base}/cell-shifts` && method === "POST") return Response.json({ moved: 2 });
      if (url.pathname === `${base}/${question.id}` && method === "DELETE") return Response.json({ deleted: true });
      if (url.pathname === `${base}/${question.id}/resolve` && method === "POST") {
        return Response.json({ ...question, resolved: { by: question.author, at: "2026-11-25T13:00:00.000Z" } });
      }
      if (url.pathname === `${base}/${question.id}` && method === "PATCH") {
        return Response.json({ ...question, body: "Did they use the trial?", edited: "2026-11-25T13:00:00.000Z" });
      }
      if (url.pathname === `${base}/${question.id}/images/0` && method === "GET") {
        return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
      }
      if (url.pathname === `${base}/${question.id}/images/1` && method === "GET") {
        return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
      }
      if (url.pathname.startsWith("/drive/api/blobs/") && method === "PUT") {
        const bytes = new Uint8Array(
          await new Response(init?.body as ConstructorParameters<typeof Response>[0]).arrayBuffer(),
        );
        return Response.json({ sha256: url.pathname.split("/").pop(), size: bytes.byteLength }, { status: 201 });
      }
      if (url.pathname === "/drive/api/items/item_churn_q3/mentionable" && method === "GET") {
        return Response.json({
          people: [{ id: "person_rafa_01", name: "Rafael Lima", email: "rafael@northwind.example.com" }],
        });
      }
      return Response.json({ error: "forbidden" }, { status: 403 });
    }) as typeof fetch,
  });
  const routes = driveRoutes(client, { links: new DriveLinks(current.engine.database.db), saver: null });
  return { routes, seen };
}

const post = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);

function imageForm(bytes: Uint8Array, type: string) {
  const form = new FormData();
  form.append("image", new File([bytes], "shot", { type }));
  return { method: "POST", body: form };
}

describe("comments through the engine", () => {
  it("stores a comment image in the Drive by its bytes and answers the reference the comment takes", async () => {
    const { routes, seen } = await setup();
    const stored = await routes.request("/comment-images", imageForm(png, "image/png"));
    expect(stored.status).toBe(201);
    const ref = (await stored.json()) as { sha256: string; size: number; mediaType: string };
    expect(ref).toMatchObject({ size: png.byteLength, mediaType: "image/png" });
    expect(seen.map((call) => [call.method, call.path])).toEqual([["PUT", `/drive/api/blobs/${ref.sha256}`]]);
  });

  it("refuses a comment image whose bytes are not an image the comments take, whatever type it claims", async () => {
    const { routes, seen } = await setup();
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect((await routes.request("/comment-images", imageForm(svg, "image/png"))).status).toBe(400);
    expect((await routes.request("/comment-images", { method: "POST", body: new FormData() })).status).toBe(400);
    const huge = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(6_000_000));
        controller.close();
      },
    });
    const streamed = await routes.request("/comment-images", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: huge,
      duplex: "half",
    } as RequestInit);
    expect(streamed.status).toBe(413);
    expect(seen).toEqual([]);
  });

  it("lists, adds and deletes through the Drive, checked against the contract", async () => {
    const { routes, seen } = await setup();
    expect(await (await routes.request("/items/item_churn_q3/comments")).json()).toEqual({
      comments: [question],
      canComment: true,
    });
    const added = await routes.request(
      "/items/item_churn_q3/comments",
      post({ body: "Yes, 72%.", parentId: question.id }),
    );
    expect(added.status).toBe(201);
    expect(await added.json()).toMatchObject({ parentId: question.id, mine: true });
    const gone = await routes.request(`/items/item_churn_q3/comments/${question.id}`, { method: "DELETE" });
    expect(await gone.json()).toEqual({ deleted: true });
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/items/item_churn_q3/comments"],
      ["POST", "/drive/api/items/item_churn_q3/comments"],
      ["DELETE", `/drive/api/items/item_churn_q3/comments/${question.id}`],
    ]);
    expect(JSON.parse(seen[1]?.body ?? "{}")).toEqual({ body: "Yes, 72%.", parentId: question.id });
  });

  it("resolves, edits and shows the images of a comment through the Drive", async () => {
    const { routes, seen } = await setup();
    const resolved = await routes.request(
      `/items/item_churn_q3/comments/${question.id}/resolve`,
      post({ reopen: false }),
    );
    expect(await resolved.json()).toMatchObject({ id: question.id, resolved: { by: { id: question.author.id } } });
    const edited = await routes.request(`/items/item_churn_q3/comments/${question.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "Did they use the trial?", mentions: [] }),
    });
    expect(await edited.json()).toMatchObject({ body: "Did they use the trial?", edited: "2026-11-25T13:00:00.000Z" });
    const image = await routes.request(`/items/item_churn_q3/comments/${question.id}/images/0`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(image.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([137, 80, 78, 71]);
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["POST", `/drive/api/items/item_churn_q3/comments/${question.id}/resolve`],
      ["PATCH", `/drive/api/items/item_churn_q3/comments/${question.id}`],
      ["GET", `/drive/api/items/item_churn_q3/comments/${question.id}/images/0`],
    ]);
  });

  it("refuses an image position out of range or a type that is not an image the comments take", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request(`/items/item_churn_q3/comments/${question.id}/images/4`)).status).toBe(404);
    expect((await routes.request(`/items/item_churn_q3/comments/${question.id}/images/x`)).status).toBe(404);
    expect(seen).toEqual([]);
    expect((await routes.request(`/items/item_churn_q3/comments/${question.id}/images/1`)).status).toBe(502);
    expect(
      (await routes.request(`/items/item_churn_q3/comments/${question.id}/resolve`, post({ reopen: "yes" }))).status,
    ).toBe(400);
  });

  it("moves the cell comments through the Drive when rows or columns go in or out", async () => {
    const { routes, seen } = await setup();
    const shift = { sheet: "sheet-1", axis: "rows", type: "insert", start: 2, count: 1 };
    const moved = await routes.request("/items/item_churn_q3/comments/cell-shifts", post({ shifts: [shift] }));
    expect(await moved.json()).toEqual({ moved: 2 });
    expect(
      (await routes.request("/items/item_churn_q3/comments/cell-shifts", post({ shifts: [{ ...shift, count: 0 }] })))
        .status,
    ).toBe(400);
    expect(seen.map((call) => [call.method, call.path, JSON.parse(call.body)])).toEqual([
      ["POST", "/drive/api/items/item_churn_q3/comments/cell-shifts", { shifts: [shift] }],
    ]);
  });

  it("refuses empty text and bad ids before calling the Drive, and keeps the Drive's refusals", async () => {
    const { routes, seen } = await setup();
    expect((await routes.request("/items/item_churn_q3/comments", post({ body: "  " }))).status).toBe(400);
    expect((await routes.request("/items/..%2Fadmin/comments")).status).toBe(404);
    expect(seen).toEqual([]);
    expect((await routes.request("/items/item_churn_q3/comments/comment_other_01", { method: "DELETE" })).status).toBe(
      403,
    );
  });

  it("finds the people who can be mentioned and passes the mentions on", async () => {
    const { routes, seen } = await setup();
    const found = await routes.request("/items/item_churn_q3/mentionable?q=ra");
    expect(await found.json()).toEqual({
      people: [{ id: "person_rafa_01", name: "Rafael Lima", email: "rafael@northwind.example.com" }],
    });
    await routes.request(
      "/items/item_churn_q3/comments",
      post({ body: "@Rafael Lima can you check?", mentions: ["person_rafa_01"] }),
    );
    expect(seen.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/drive/api/items/item_churn_q3/mentionable"],
      ["POST", "/drive/api/items/item_churn_q3/comments"],
    ]);
    expect(JSON.parse(seen[1]?.body ?? "{}")).toMatchObject({ mentions: ["person_rafa_01"] });
    expect((await routes.request(`/items/item_churn_q3/mentionable?q=${"x".repeat(101)}`)).status).toBe(400);
  });

  it("does not hand the screen an answer that breaks the contract", async () => {
    const { routes } = await setup(true);
    expect((await routes.request("/items/item_churn_q3/comments")).status).toBe(502);
  });
});
