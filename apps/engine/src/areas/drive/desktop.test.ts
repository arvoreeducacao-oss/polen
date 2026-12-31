import { describe, expect, it } from "vitest";
import { DriveMe } from "@polen/shared";
import { DriveClient, desktopDrivePrefix, type DriveEndpoint } from "./client.ts";
import { DriveLinks } from "./links.ts";
import { driveRoutes } from "./routes.ts";
import { testEngine } from "../work/test/engine.ts";

const me = { id: "person_iara_001", email: "iara@northwind.example.com", name: "Iara Teles" };

function desktopClient(state: { endpoint: DriveEndpoint | null }) {
  const fetched: string[] = [];
  const signed: string[] = [];
  const client = new DriveClient({
    endpoint: () => state.endpoint,
    fetch: (async (input: string | URL | Request) => {
      fetched.push(String(input));
      return Response.json(me);
    }) as typeof fetch,
  });
  const signer = (method: string, target: string) => {
    signed.push(`${method} ${target}`);
    return "v1.desktop.signature";
  };
  return { client, fetched, signed, signer };
}

describe("the Drive from a linked desktop", () => {
  it("goes through the gateway and signs the Drive's own path, with the query", async () => {
    const state: { endpoint: DriveEndpoint | null } = { endpoint: null };
    const { client, fetched, signed, signer } = desktopClient(state);
    state.endpoint = { origin: "https://polen.northwind.example.com", fetchPrefix: desktopDrivePrefix, sign: signer };
    expect(await client.request("GET", "/search?q=pricing", DriveMe)).toMatchObject({ ok: true });
    expect(fetched).toEqual(["https://polen.northwind.example.com/gateway/drive/api/search?q=pricing"]);
    expect(signed).toEqual(["GET /drive/api/search?q=pricing"]);
  });

  it("reads as not connected until the desktop joins, and as left when it is unlinked mid-call", async () => {
    const state: { endpoint: DriveEndpoint | null } = { endpoint: null };
    const { client, fetched } = desktopClient(state);
    const engine = await testEngine();
    try {
      const routes = driveRoutes(client, { links: new DriveLinks(engine.engine.database.db), saver: null });
      expect(await (await routes.request("/status")).json()).toEqual({ state: "not_connected" });

      state.endpoint = {
        origin: "https://polen.northwind.example.com",
        fetchPrefix: desktopDrivePrefix,
        sign: () => "v1.desktop.signature",
      };
      expect(await (await routes.request("/status")).json()).toEqual({ state: "ready", person: me });

      state.endpoint = {
        origin: "https://polen.northwind.example.com",
        fetchPrefix: desktopDrivePrefix,
        sign: () => {
          throw new Error("desktop_unlinked");
        },
      };
      expect(await (await routes.request("/status")).json()).toEqual({ state: "device_revoked" });
      expect(fetched).toHaveLength(1);
    } finally {
      engine.close();
    }
  });

  it("reads answers from a fetch whose responses are not this runtime's Response class", async () => {
    const foreign = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      body: null,
      json: async () => me,
    };
    const client = new DriveClient({
      baseUrl: "http://drive.internal:8090",
      sign: () => "signed",
      fetch: (async () => foreign) as unknown as typeof fetch,
    });
    expect(await client.request("GET", "/me", DriveMe)).toEqual({ ok: true, data: me });
  });
});
