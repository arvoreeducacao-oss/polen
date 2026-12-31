import { describe, expect, it } from "vitest";
import { DriveClient } from "./client.ts";
import { screensCanvasViewRoutes } from "./screens-view-canvas.ts";

const file = "file_northwind_01";

type Sent = { method: string; path: string; body: unknown };

const pages = [
  { key: "telas", name: "Screens", kind: "screens", sections: ["orders"] },
  { key: "flows", name: "Flows", kind: "board", sections: [] },
];

const guide = {
  text: "## Visual\n- tables use --surface",
  version: 2,
  updatedBy: "Ada",
  updatedAt: "2026-11-02T10:00:00.000Z",
  changes: [{ by: "Ada", at: "2026-11-02T10:00:00.000Z", change: "edited by hand" }],
  lessons: [{ kind: "approved", at: "2026-11-03T10:00:00.000Z", by: "Lin", proposal: "checkout", screen: "cart" }],
};

function viewer() {
  const sent: Sent[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/drive/api", "") + url.search;
    const method = init?.method ?? "GET";
    const raw = init?.body;
    sent.push({ method, path, body: typeof raw === "string" ? JSON.parse(raw) : null });
    const json = (value: unknown, status = 200) => Response.json(value, { status });
    const files = `/screens-files/${file}`;
    if (path === `${files}/pages` && method === "POST") return json({ page: pages[1], pages }, 201);
    if (path === `${files}/pages/flows` && method === "PATCH") return json({ pages: [...pages].reverse() });
    if (path === `${files}/pages/flows` && method === "DELETE") return json({ pages: [pages[0]], movedTo: "telas" });
    if (path === `${files}/sections/orders/page`) return json({ pages });
    if (path === `${files}/boards/flows?since=3`) return json({ page: "flows", rev: 3, same: true });
    if (path === `${files}/boards/flows`) {
      if (method === "POST") return json({ page: "flows", rev: 4, ops: [{ op: "delete", id: "a" }], refs: {} });
      return json({ page: "flows", name: "Flows", rev: 3, items: { a: { id: "a", type: "sticky", text: "Idea" } } });
    }
    if (path === `${files}/boards/telas`) return json({ error: "invalid" }, 400);
    if (path === `${files}/boards/flows/images/${"a".repeat(32)}.png`) {
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48]), {
        headers: { "content-type": "application/octet-stream" },
      });
    }
    if (path === `${files}/guide`) return json(guide);
    return json({ error: "not_found" }, 404);
  };
  const client = new DriveClient({ baseUrl: "http://drive.test", sign: () => "signed", fetch: fetchImpl });
  const app = screensCanvasViewRoutes(() => client);
  const call = (method: string, path: string, body?: unknown) =>
    app.request(`http://engine.test/${file}/api${path}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  return { sent, call };
}

describe("pages, boards and the guide in the screens viewer over the Drive", () => {
  it("creates, renames, moves and deletes pages in the shape the tabs expect", async () => {
    const { sent, call } = viewer();
    const made = await call("POST", "/pages", { name: "Flows", kind: "board", by: "Ada" });
    expect(made.status).toBe(201);
    expect(await made.json()).toEqual({
      id: "flows",
      name: "Flows",
      kind: "board",
      pages: [
        { id: "telas", name: "Screens", sections: ["orders"] },
        { id: "flows", name: "Flows", kind: "board", sections: [] },
      ],
    });
    expect(sent.at(-1)).toMatchObject({ method: "POST", body: { name: "Flows", kind: "board" } });

    expect(
      (
        (await (await call("POST", "/pages/flows", { index: 0, by: "Ada" })).json()) as { pages: { id: string }[] }
      ).pages.map((page) => page.id),
    ).toEqual(["flows", "telas"]);
    expect(sent.at(-1)).toMatchObject({ method: "PATCH", body: { index: 0 } });

    expect(await (await call("POST", "/pages/flows/delete", {})).json()).toEqual({
      pages: [{ id: "telas", name: "Screens", sections: ["orders"] }],
      movedTo: "telas",
    });
    expect((await call("POST", "/sections/orders/page", { page: "telas" })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ method: "PUT", body: { page: "telas" } });
    expect((await call("POST", "/pages", { name: "" })).status).toBe(400);
    expect((await call("POST", "/pages/Bad_Key", { name: "x" })).status).toBe(404);
  });

  it("reads a board, says when it did not change, saves ops and takes previews without a live channel", async () => {
    const { sent, call } = viewer();
    expect(await (await call("GET", "/boards/flows")).json()).toMatchObject({ rev: 3, items: { a: { text: "Idea" } } });
    expect(await (await call("GET", "/boards/flows?since=3")).json()).toEqual({ page: "flows", rev: 3, same: true });
    const saved = await call("POST", "/boards/flows", {
      ops: [{ op: "delete", id: "a" }],
      client: "client-01",
      by: "Ada",
    });
    expect(await saved.json()).toEqual({ page: "flows", rev: 4, count: 1 });
    expect(sent.at(-1)?.body).toEqual({ ops: [{ op: "delete", id: "a" }] });
    expect((await call("POST", "/boards/flows/preview", { client: "client-01", items: [] })).status).toBe(204);
    expect((await call("POST", "/boards/telas", { ops: [{ op: "delete", id: "a" }] })).status).toBe(400);
    expect((await call("POST", "/boards/flows", { ops: [] })).status).toBe(400);
    const picture = await call("GET", `/boards/flows/images/${"a".repeat(32)}.png`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(picture.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await call("GET", "/boards/flows/images/evil.svg")).status).toBe(404);
    expect((await call("GET", `/boards/flows/images/${"b".repeat(32)}.png`)).status).toBe(404);
  });

  it("serves the AI panel's guide calls from the Drive guide", async () => {
    const { sent, call } = viewer();
    expect(await (await call("GET", "/ai/guide")).json()).toEqual({
      text: guide.text,
      updatedBy: "Ada",
      updatedAt: guide.updatedAt,
      changes: guide.changes,
      lessons: guide.lessons,
    });
    const saved = await call("PUT", "/ai/guide", { text: "## Tone\n- short" });
    expect(saved.status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ method: "PUT", body: { text: "## Tone\n- short", change: "edited by hand" } });
    expect((await call("PUT", "/ai/guide", {})).status).toBe(400);
  });
});
