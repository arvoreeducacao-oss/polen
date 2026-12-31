import { describe, expect, it } from "vitest";
import { NoticeServiceWidgets } from "./widget-phones.ts";

const url = "http://notices.northwind.test:3001";
const box = { epk: "epk", nonce: "nonce", ct: "ct" };

function service(answer: (method: string, path: string) => Response) {
  const calls: { method: string; path: string; authorization: string | null; body: unknown }[] = [];
  const phones = new NoticeServiceWidgets({
    url,
    tokenFile: "/var/run/secrets/phone-notices/token",
    readToken: async () => "token-1\n",
    fetch: async (input, init) => {
      const path = String(input).slice(url.length);
      const method = init?.method ?? "GET";
      calls.push({
        method,
        path,
        authorization: new Headers(init?.headers).get("authorization"),
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      return answer(method, path);
    },
  });
  return { phones, calls };
}

describe("the phones a widget goes to", () => {
  it("asks who has a phone, keeps the boxes and forgets them, signed as this service", async () => {
    const phone = { email: "Iara@northwind.example.com", key: "key", platform: "ios", readAt: null };
    const { phones, calls } = service((method) =>
      method === "POST"
        ? Response.json({ phones: [phone] })
        : method === "PUT"
          ? Response.json({ kept: 1 })
          : new Response(null, { status: 204 }),
    );
    expect(await phones.phonesOf(["iara@northwind.example.com"])).toEqual([
      { ...phone, email: "iara@northwind.example.com" },
    ]);
    expect(await phones.keep("w1", "iara@northwind.example.com", [{ key: "key", box }])).toBe(1);
    await phones.forget("w1");
    expect(calls).toEqual([
      {
        method: "POST",
        path: "/v1/widgets/phones",
        authorization: "Bearer token-1",
        body: { to: ["iara@northwind.example.com"] },
      },
      {
        method: "PUT",
        path: "/v1/widgets/w1",
        authorization: "Bearer token-1",
        body: { to: "iara@northwind.example.com", boxes: [{ key: "key", box }] },
      },
      { method: "DELETE", path: "/v1/widgets/w1", authorization: "Bearer token-1", body: null },
    ]);
  });

  it("asks nothing for nobody, and fails out loud when the service refuses", async () => {
    const { phones, calls } = service(() => new Response("no", { status: 403 }));
    expect(await phones.phonesOf([])).toEqual([]);
    expect(calls).toEqual([]);
    await expect(phones.forget("w1")).rejects.toThrow("the phone service answered 403");
  });
});
