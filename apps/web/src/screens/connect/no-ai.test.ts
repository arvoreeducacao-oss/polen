import { describe, expect, it, vi } from "vitest";
import { aiSetupLater, aiSetupPath, noAiRedirect, opensWithoutAi, setsUpCompanyAi, setUpAiLater } from "./no-ai.tsx";

describe("the app without any AI", () => {
  it("still opens when there are chats to read, or a chat, search, Files or the Drive is opened directly", () => {
    expect(opensWithoutAi("/", 3)).toBe(true);
    expect(opensWithoutAi("/drive/i/item_1", 0)).toBe(true);
    expect(opensWithoutAi("/drive/f/folder_1", 0)).toBe(true);
    expect(opensWithoutAi("/drive", 0)).toBe(true);
    expect(opensWithoutAi("/screenbook/crm/home", 0)).toBe(true);
    expect(opensWithoutAi("/drivex", 0)).toBe(false);
    expect(opensWithoutAi("/c/chat_1", 0)).toBe(true);
    expect(opensWithoutAi("/search", 0)).toBe(true);
    expect(opensWithoutAi("/files/file_1", 0)).toBe(true);
    expect(opensWithoutAi("/", 0)).toBe(false);
    expect(opensWithoutAi("/projects", 0)).toBe(false);
  });

  it("sends the person to set up an AI where this engine does it", () => {
    expect(aiSetupPath(true, false)).toBe("/welcome");
    expect(aiSetupPath(true, true)).toBe("/connect");
    expect(aiSetupPath(false, false)).toBe("/connect");
  });

  it("opens settings and everything under it without any AI, so the first admin reaches the company console", () => {
    expect(opensWithoutAi("/settings", 0)).toBe(true);
    expect(opensWithoutAi("/settings/company", 0)).toBe(true);
    expect(opensWithoutAi("/settings/company/connections", 0)).toBe(true);
    expect(opensWithoutAi("/settingsx", 0)).toBe(false);
  });

  it("opens the company agents without any AI, since an admin sets them up", () => {
    expect(opensWithoutAi("/agents", 0)).toBe(true);
    expect(opensWithoutAi("/agents/tech-requests/prompt", 0)).toBe(true);
    expect(opensWithoutAi("/agentsx", 0)).toBe(false);
  });

  it("sends a person with no AI of their own or from the company to set one up, except where reading or setup works", () => {
    const none = {
      conversations: 0,
      ownConnections: 0,
      companyConnections: 0,
      local: false,
      linked: false,
      setupLater: false,
    };
    expect(noAiRedirect({ ...none, pathname: "/" })).toBe("/connect");
    expect(noAiRedirect({ ...none, pathname: "/projects" })).toBe("/connect");
    expect(noAiRedirect({ ...none, pathname: "/", local: true })).toBe("/welcome");
    expect(noAiRedirect({ ...none, pathname: "/connect" })).toBeNull();
    expect(noAiRedirect({ ...none, pathname: "/settings/company/connections" })).toBeNull();
    expect(noAiRedirect({ ...none, pathname: "/search" })).toBeNull();
    expect(noAiRedirect({ ...none, pathname: "/projects", companyConnections: 1 })).toBeNull();
    expect(noAiRedirect({ ...none, pathname: "/projects", ownConnections: 1 })).toBeNull();
    expect(noAiRedirect({ ...none, pathname: "/drive/i/item_1" })).toBeNull();
  });

  it("lets the person in with no AI once they chose to set one up later", () => {
    const later = {
      conversations: 0,
      ownConnections: 0,
      companyConnections: 0,
      local: false,
      linked: false,
      setupLater: true,
    };
    expect(noAiRedirect({ ...later, pathname: "/" })).toBeNull();
    expect(noAiRedirect({ ...later, pathname: "/projects" })).toBeNull();
    expect(noAiRedirect({ ...later, pathname: "/", local: true })).toBeNull();
  });

  it("remembers in this browser that the person chose to set up an AI later", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    expect(aiSetupLater()).toBe(false);
    setUpAiLater();
    expect(aiSetupLater()).toBe(true);
    vi.unstubAllGlobals();
  });

  it("keeps asking without storage, as in a private window", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => setUpAiLater()).not.toThrow();
    expect(aiSetupLater()).toBe(false);
    vi.unstubAllGlobals();
  });

  it("offers to turn on the company's AI only to an admin whose company has none yet", () => {
    const admin = {
      person: {
        id: "org_iara",
        name: "Iara Teles",
        email: "iara@northwind.example",
        role: "admin" as const,
        groups: [],
      },
      connections: [],
    };
    expect(setsUpCompanyAi(admin)).toBe(true);
    expect(setsUpCompanyAi({ ...admin, person: { ...admin.person, role: "member" } })).toBe(false);
    expect(
      setsUpCompanyAi({
        ...admin,
        connections: [{ id: "org_con", provider: "anthropic", label: "Northwind Anthropic", models: [], engines: [] }],
      }),
    ).toBe(false);
    expect(setsUpCompanyAi(null)).toBe(false);
    expect(setsUpCompanyAi(undefined)).toBe(false);
  });
});
