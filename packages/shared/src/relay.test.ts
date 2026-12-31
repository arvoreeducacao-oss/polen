import { describe, expect, it } from "vitest";
import { RelayBrowserLinkBody, RelayLinkBody, ServiceAddress } from "./relay.ts";

describe("a service address", () => {
  it("takes https anywhere and plain http only on this computer", () => {
    expect(ServiceAddress.safeParse("https://polen.northwind.example.com").success).toBe(true);
    expect(ServiceAddress.safeParse("http://127.0.0.1:8443").success).toBe(true);
    expect(ServiceAddress.safeParse("http://localhost:8443").success).toBe(true);
    expect(ServiceAddress.safeParse("http://[::1]:8443").success).toBe(true);
    expect(ServiceAddress.safeParse("http://polen.northwind.example.com").success).toBe(false);
    expect(ServiceAddress.safeParse("http://10.0.0.5:8443").success).toBe(false);
    expect(ServiceAddress.safeParse("http://localhost.northwind.example.com").success).toBe(false);
    expect(ServiceAddress.safeParse("ftp://127.0.0.1").success).toBe(false);
    expect(ServiceAddress.safeParse("not an address").success).toBe(false);
  });

  it("lets a desktop link to a gateway on this computer, and nowhere else over plain http", () => {
    const token = `moss1.moss-northwind.dev_${"a".repeat(16)}.${"b".repeat(43)}`;
    expect(RelayBrowserLinkBody.safeParse({ serverUrl: "http://127.0.0.1:8443" }).success).toBe(true);
    expect(RelayBrowserLinkBody.safeParse({ serverUrl: "http://polen.northwind.example.com" }).success).toBe(false);
    expect(RelayLinkBody.safeParse({ serverUrl: "http://localhost:8443", token }).success).toBe(true);
    expect(RelayLinkBody.safeParse({ serverUrl: "http://polen.northwind.example.com", token }).success).toBe(false);
  });

  it("takes a device token under the old and the new version name", () => {
    const tail = `moss-northwind.dev_${"a".repeat(16)}.${"b".repeat(43)}`;
    const serverUrl = "http://127.0.0.1:8443";
    expect(RelayLinkBody.safeParse({ serverUrl, token: `moss1.${tail}` }).success).toBe(true);
    expect(RelayLinkBody.safeParse({ serverUrl, token: `polen1.${tail}` }).success).toBe(true);
    expect(RelayLinkBody.safeParse({ serverUrl, token: `other1.${tail}` }).success).toBe(false);
  });
});
