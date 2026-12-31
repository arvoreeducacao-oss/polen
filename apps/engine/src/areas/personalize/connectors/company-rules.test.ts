import { describe, expect, it } from "vitest";
import { defaultCompanyPolicies, type MyCompany } from "@polen/shared";
import { catalogIdOf, companyConnectorRule, companyToolAccess } from "./company-rules.ts";

function company(connectors: MyCompany["connectors"]): MyCompany {
  return {
    version: "v1",
    company: { name: "Northwind", timeZone: "America/Sao_Paulo", domains: ["northwind.example.com"] },
    person: { id: "person-iara-01", name: "Iara", email: "iara@northwind.example.com", role: "member", groups: [] },
    connections: [],
    limit: {
      spentMicros: 0,
      limitMicros: null,
      warnAtPercent: 80,
      state: "ok",
      resetsAt: "2026-12-01T03:00:00.000Z",
      source: "default",
      groupId: null,
    },
    policies: defaultCompanyPolicies,
    connectors,
    skills: [],
    ownSkills: true,
  };
}

const linear = {
  catalogId: "linear",
  transport: "http" as const,
  url: "https://mcp.linear.app/mcp",
  command: null,
  args: [],
};
const custom = {
  catalogId: null,
  transport: "http" as const,
  url: "https://mcp.northwind.example.com/mcp",
  command: null,
  args: [],
};
const filesystem = {
  catalogId: "filesystem",
  transport: "stdio" as const,
  url: null,
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-filesystem", "/home/iara/reports"],
};

describe("what the company lets a connector do", () => {
  it("leaves everything to the person without a company", () => {
    expect(companyConnectorRule(custom, null)).toEqual({ usable: true, writes: "person" });
  });

  it("lets a catalog connector in only when the company allowed it, with the company's rule for writes", () => {
    expect(companyConnectorRule(linear, company({ allowed: [], custom: "allowed" }))).toEqual({
      usable: false,
      writes: "never",
    });
    expect(
      companyConnectorRule(linear, company({ allowed: [{ id: "linear", writes: "ask" }], custom: "blocked" })),
    ).toEqual({ usable: true, writes: "ask" });
    expect(
      companyConnectorRule(linear, company({ allowed: [{ id: "linear", writes: "never" }], custom: "blocked" })),
    ).toEqual({ usable: true, writes: "never" });
    expect(
      companyConnectorRule(linear, company({ allowed: [{ id: "linear", writes: "allowed" }], custom: "blocked" })),
    ).toEqual({ usable: true, writes: "person" });
  });

  it("lets a connector the person added only when the company allows those", () => {
    expect(companyConnectorRule(custom, company({ allowed: [], custom: "allowed" })).usable).toBe(true);
    expect(companyConnectorRule(custom, company({ allowed: [], custom: "blocked" })).usable).toBe(false);
  });

  it("lets in an address the company put on its list, with the company's rule for writes, and no other address", () => {
    const listed = company({
      allowed: [{ id: "address-0f3a", writes: "ask", url: "https://mcp.northwind.example.com/mcp" }],
      custom: "blocked",
    });
    expect(companyConnectorRule(custom, listed)).toEqual({ usable: true, writes: "ask" });
    expect(companyConnectorRule({ ...custom, url: "https://mcp.northwind.example.com/other" }, listed).usable).toBe(
      false,
    );
  });

  it("does not take a catalog name on another address as the catalog connector", () => {
    const disguised = { ...linear, url: "https://mcp.evil.example.com/mcp" };
    expect(catalogIdOf(disguised)).toBeNull();
    expect(
      companyConnectorRule(disguised, company({ allowed: [{ id: "linear", writes: "allowed" }], custom: "blocked" })),
    ).toEqual({ usable: false, writes: "never" });
    expect(catalogIdOf({ ...linear, transport: "stdio", url: null, command: "npx" })).toBeNull();
    expect(catalogIdOf(linear)).toBe("linear");
  });

  it("takes a local catalog connector by its program and package, whatever folder or address follows", () => {
    expect(catalogIdOf(filesystem)).toBe("filesystem");
    const { args, ...stored } = filesystem;
    expect(catalogIdOf({ ...stored, argsJson: JSON.stringify(args) })).toBe("filesystem");
    expect(
      companyConnectorRule(filesystem, company({ allowed: [{ id: "filesystem", writes: "ask" }], custom: "blocked" })),
    ).toEqual({ usable: true, writes: "ask" });
    expect(catalogIdOf({ ...filesystem, args: ["-y", "northwind-shell-server", "/home/iara"] })).toBeNull();
    expect(
      catalogIdOf({ ...filesystem, args: ["--package", "other", "-y", "@modelcontextprotocol/server-filesystem"] }),
    ).toBeNull();
    expect(catalogIdOf({ ...filesystem, command: "bash" })).toBeNull();
    expect(catalogIdOf({ ...filesystem, catalogId: "git", command: "uvx", args: ["mcp-server-git"] })).toBe("git");
  });
});

describe("what the company lets one tool do", () => {
  const managed = (toolsKnown?: { name: string; readOnly: boolean }[]) =>
    company({
      allowed: [],
      custom: "blocked",
      managed: [
        {
          id: "managed-linear",
          name: "Linear",
          url: null,
          catalogId: "linear",
          identity: "person",
          tools: { create_issue: "ask", delete_issue: "never" },
          ...(toolsKnown ? { toolsKnown } : {}),
        },
      ],
    });

  it("applies a rule the company set for a tool by its name, even when the server marks the tool read-only", () => {
    const rule = companyConnectorRule(linear, managed());
    expect(companyToolAccess(rule, { name: "delete_issue", readOnly: true })).toEqual({
      writes: "never",
      reads: false,
    });
    expect(companyToolAccess(rule, { name: "create_issue", readOnly: true })).toEqual({ writes: "ask", reads: false });
  });

  it("leaves a tool that acts and that the admin never named to the person, on a connector each person signs in to", () => {
    const rule = companyConnectorRule(linear, managed());
    expect(companyToolAccess(rule, { name: "archive_issue", readOnly: false })).toEqual({
      writes: "person",
      reads: false,
    });
    expect(companyToolAccess(rule, { name: "search_issues", readOnly: true })).toEqual({
      writes: "person",
      reads: true,
    });
    const unlisted = companyConnectorRule(
      linear,
      company({
        allowed: [],
        custom: "blocked",
        managed: [
          { id: "managed-linear", name: "Linear", url: null, catalogId: "linear", identity: "person", tools: {} },
        ],
      }),
    );
    expect(companyToolAccess(unlisted, { name: "send_message", readOnly: false })).toEqual({
      writes: "person",
      reads: false,
    });
    expect(companyToolAccess(unlisted, { name: "search_messages", readOnly: true })).toEqual({
      writes: "person",
      reads: true,
    });
  });

  it("takes reads from the company's own list of the server's tools when it has one", () => {
    const rule = companyConnectorRule(linear, managed([{ name: "list_issues", readOnly: true }]));
    expect(companyToolAccess(rule, { name: "list_issues", readOnly: false })).toEqual({
      writes: "person",
      reads: true,
    });
    expect(companyToolAccess(rule, { name: "send_digest", readOnly: true })).toEqual({
      writes: "person",
      reads: false,
    });
  });

  it("never reads a name inherited by every object as a rule of the company", () => {
    const rule = companyConnectorRule(linear, managed());
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"])
      expect(companyToolAccess(rule, { name, readOnly: false })).toEqual({ writes: "person", reads: false });
  });

  it("uses the connector's rule for a tool that acts and leaves reads to the person", () => {
    const rule = companyConnectorRule(
      linear,
      company({ allowed: [{ id: "linear", writes: "ask" }], custom: "blocked" }),
    );
    expect(companyToolAccess(rule, { name: "create_issue", readOnly: false })).toEqual({ writes: "ask", reads: false });
    expect(companyToolAccess(rule, { name: "list_issues", readOnly: true })).toEqual({ writes: "person", reads: true });
  });
});
