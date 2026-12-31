import { describe, expect, it } from "vitest";
import { LocalComputers } from "./computers.ts";

const computers = new LocalComputers([
  {
    email: "ada@northwind.example.com",
    sub: "1001",
    name: "moss-ada",
    url: "http://127.0.0.1:4601",
    displayName: "Ada",
  },
  { email: "grace@northwind.example.com", name: "moss-grace", url: "http://127.0.0.1:4602" },
]);

const ada = { sub: "1001", email: "Ada@Northwind.example.com", name: "Ada" };
const grace = { sub: "2002", email: "grace@northwind.example.com", name: "Grace" };
const zed = { sub: "3003", email: "zed@northwind.example.com", name: "Zed" };

describe("computers on one machine", () => {
  it("gives each listed person their own computer, by email", async () => {
    expect(computers.nameFor(ada)).toBe("moss-ada");
    expect(computers.nameFor(grace)).toBe("moss-grace");
    expect(await computers.open(grace)).toEqual({
      state: "ready",
      target: { name: "moss-grace", url: new URL("http://127.0.0.1:4602") },
    });
    expect((await computers.running("moss-ada"))?.url.toString()).toBe("http://127.0.0.1:4601/");
    expect(await computers.running("moss-nobody")).toBeNull();
  });

  it("tells the company services who owns each computer, and lists them all", async () => {
    expect(await computers.ownerOf("moss-ada")).toEqual({
      sub: "1001",
      email: "ada@northwind.example.com",
      name: "Ada",
    });
    expect(await computers.ownerOf("moss-grace")).toEqual({
      sub: null,
      email: "grace@northwind.example.com",
      name: null,
    });
    expect(await computers.ownerOf("moss-nobody")).toBeNull();
    expect((await computers.list()).map((listing) => [listing.name, listing.owner.email])).toEqual([
      ["moss-ada", "ada@northwind.example.com"],
      ["moss-grace", "grace@northwind.example.com"],
    ]);
  });

  it("has no computer for someone not listed", async () => {
    const name = computers.nameFor(zed);
    expect(name).toMatch(/^moss-[a-f0-9]{20}$/);
    expect(await computers.open(zed)).toEqual({ state: "failed", name });
    expect(await computers.ownerOf(name)).toBeNull();
  });
});
