import { describe, expect, it } from "vitest";
import { KeepPhoneWidgetBody } from "@polen/shared";
import { CompanyClient } from "./client.ts";

const orgUrl = "https://polen.northwind.example.com";

function org(answer: (target: string, body: string) => Response) {
  const calls: { method: string; target: string; body: string; signed: boolean }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = typeof init?.body === "string" ? init.body : "";
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method ?? "GET",
      target: url.pathname,
      body,
      signed: headers.get("x-moss-device") === "signed",
    });
    return answer(url.pathname, body);
  }) as typeof fetch;
  return { calls, fetch: fetchImpl, sign: () => "signed" };
}

describe("company connectors through the company client", () => {
  it("lists a connector's tools and calls one, signed as this computer", async () => {
    const service = org((target) =>
      target.endsWith("/tools")
        ? Response.json({
            tools: [
              {
                name: "search_customers",
                title: null,
                description: "Search customers.",
                inputSchema: { type: "object" },
                readOnly: true,
                destructive: false,
                writes: "allowed",
              },
            ],
          })
        : Response.json({ output: "2 customers", isError: false }),
    );
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: service.sign }), fetch: service.fetch });

    expect((await client.managedTools("address-0123456789abcdef"))?.map((tool) => tool.name)).toEqual([
      "search_customers",
    ]);
    const result = await client.callManaged(
      "address-0123456789abcdef",
      "search_customers",
      { query: "Lumen" },
      new AbortController().signal,
    );
    expect(result).toEqual({ output: "2 customers", isError: false });
    expect(service.calls.map(({ method, target, signed }) => ({ method, target, signed }))).toEqual([
      { method: "GET", target: "/org/api/engine/managed-connectors/address-0123456789abcdef/tools", signed: true },
      { method: "POST", target: "/org/api/engine/managed-connectors/address-0123456789abcdef/call", signed: true },
    ]);
    expect(JSON.parse(service.calls[1]!.body)).toEqual({ tool: "search_customers", arguments: { query: "Lumen" } });
  });

  it("asks the company whether a tool only reads", async () => {
    const service = org(() => Response.json({ reads: true }));
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: service.sign }), fetch: service.fetch });
    expect(await client.widgetToolReads("hub", "find/customers")).toBe(true);
    expect(service.calls.map(({ method, target }) => ({ method, target }))).toEqual([
      { method: "GET", target: "/org/api/engine/managed-connectors/hub/widget-tools/find%2Fcustomers" },
    ]);
  });

  it("turns a refusal or a bad answer into a plain tool error", async () => {
    const refused = org(() => Response.json({ error: "tool_not_allowed" }, { status: 403 }));
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: refused.sign }), fetch: refused.fetch });
    expect(await client.callManaged("hub", "refund_invoice", {}, new AbortController().signal)).toEqual({
      output: "The company does not allow this tool.",
      isError: true,
    });
    expect(await client.managedTools("hub")).toBeNull();
    expect(await client.widgetToolReads("hub", "refund_invoice")).toBe(false);

    const broken = org(() => new Response("not json", { status: 200 }));
    const other = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: broken.sign }), fetch: broken.fetch });
    expect((await other.callManaged("hub", "x", {}, new AbortController().signal)).isError).toBe(true);
  });
});

describe("keeping a phone widget through the company client", () => {
  const body = KeepPhoneWidgetBody.parse({
    family: "wg_first",
    revision: "wg_first",
    connectorId: "address-1",
    tool: "list_requests",
    recipe: {
      schemaVersion: 1,
      title: "Open requests",
      reading: { tool: "northwind__list_requests", input: {} },
      faces: {
        small: [{ type: "text", text: "{title}" }],
        medium: [{ type: "text", text: "{title}" }],
        large: [{ type: "text", text: "{title}" }],
      },
    },
    timeZone: "UTC",
    locale: "en",
  });

  it("sends the recipe signed and returns what the company kept", async () => {
    const widget = {
      id: "pw_1",
      family: "wg_first",
      revision: "wg_first",
      title: "Open requests",
      state: "active",
      problem: null,
      readAt: null,
    };
    const service = org(() => Response.json(widget));
    const client = new CompanyClient({ upstream: () => ({ base: orgUrl, sign: service.sign }), fetch: service.fetch });
    expect(await client.keepPhoneWidget(body)).toEqual(widget);
    expect(service.calls[0]).toMatchObject({ method: "POST", target: "/org/api/me/widgets", signed: true });
    expect(JSON.parse(service.calls[0]!.body)).toEqual(body);
  });

  it("says why the company refused only with a code it knows", async () => {
    const refusal = async (error: string) => {
      const service = org(() => Response.json({ error }, { status: 409 }));
      const client = new CompanyClient({
        upstream: () => ({ base: orgUrl, sign: service.sign }),
        fetch: service.fetch,
      });
      return client.keepPhoneWidget(body).catch((caught: unknown) => caught);
    };
    expect(await refusal("too_many_widgets")).toMatchObject({ status: 409, code: "too_many_widgets" });
    expect(await refusal("something else")).toMatchObject({ status: 409, code: null });
  });
});
