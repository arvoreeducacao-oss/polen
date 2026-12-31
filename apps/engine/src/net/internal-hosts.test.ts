import { describe, expect, it } from "vitest";
import { internalOrigin, InternalHostsText } from "./internal-hosts.ts";

describe("the company hosts a computer reaches inside the cluster", () => {
  it("maps each public name to the origin of its service", () => {
    const hosts = InternalHostsText.parse(
      " Wiki.Northwind.example.com = http://wiki.wiki.svc.cluster.local:3000/ ,, notes.northwind.example.com=https://notes.notes.svc:8443",
    );
    expect([...hosts]).toEqual([
      ["wiki.northwind.example.com", "http://wiki.wiki.svc.cluster.local:3000"],
      ["notes.northwind.example.com", "https://notes.notes.svc:8443"],
    ]);
    expect(InternalHostsText.parse("").size).toBe(0);
  });

  it("refuses an entry it cannot read as a public name and a bare service origin", () => {
    const entries = [
      "wiki.northwind.example.com",
      "=http://wiki.wiki.svc:3000",
      "wiki=http://wiki.wiki.svc:3000",
      "wiki.northwind.example.com:443=http://wiki.wiki.svc:3000",
      "wiki.northwind.example.com=ftp://wiki.wiki.svc:3000",
      "wiki.northwind.example.com=http://wiki.wiki.svc:3000/api",
      "wiki.northwind.example.com=http://wiki.wiki.svc:3000/?debug=1",
      "wiki.northwind.example.com=http://ada:hunter2@wiki.wiki.svc:3000",
      "wiki.northwind.example.com=not a url",
      "wiki.northwind.example.com=http://a.svc:1,wiki.northwind.example.com=http://b.svc:1",
    ];
    for (const entry of entries) expect(InternalHostsText.safeParse(entry).success, entry).toBe(false);
  });

  it("routes only https on the default port to the service", () => {
    const hosts = InternalHostsText.parse("wiki.northwind.example.com=http://wiki.wiki.svc:3000");
    expect(internalOrigin(new URL("https://wiki.northwind.example.com/api/mcp"), hosts)).toBe(
      "http://wiki.wiki.svc:3000",
    );
    expect(internalOrigin(new URL("https://WIKI.northwind.example.com:443/"), hosts)).toBe("http://wiki.wiki.svc:3000");
    expect(internalOrigin(new URL("http://wiki.northwind.example.com/"), hosts)).toBeNull();
    expect(internalOrigin(new URL("https://wiki.northwind.example.com:8443/"), hosts)).toBeNull();
    expect(internalOrigin(new URL("https://ada:pw@wiki.northwind.example.com/"), hosts)).toBeNull();
    expect(internalOrigin(new URL("https://other.northwind.example.com/"), hosts)).toBeNull();
  });
});
