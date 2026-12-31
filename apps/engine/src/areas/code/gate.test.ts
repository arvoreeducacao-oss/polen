import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultCompanyPolicies, type CompanyPolicies, type PermissionMode } from "@polen/shared";
import { ApprovalService } from "../../approvals/service.ts";
import { StreamHub } from "../../chat/stream-hub.ts";
import { openDatabase, type DatabaseHandle } from "../../db/client.ts";
import { CodeGate, gateConsent, type StandingGrants } from "./gate.ts";
import type { GateRequest, StandingGrant } from "./policy.ts";

describe("the code gate with allow everything", () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
  });

  afterEach(() => handle.close());

  function gateWith(options: {
    on: boolean;
    alwaysAsk?: Partial<CompanyPolicies["alwaysAsk"]>;
    saved?: StandingGrant[];
  }) {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: async () => ({
        ...defaultCompanyPolicies,
        alwaysAsk: { publishCode: false, sendMessages: false, runCommands: false, ...options.alwaysAsk },
      }),
      allowEverything: async () => options.on,
    });
    const asked: { kind: string; sessionAllowed: boolean }[] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push({ kind: approval.kind, sessionAllowed: approval.sessionAllowed });
      void service.decide(approval.id, "deny");
    });
    const added: StandingGrant[] = [];
    const grants: StandingGrants = {
      list: async () => options.saved ?? [],
      add: async (list) => void added.push(...list),
    };
    const gate = new CodeGate(service, grants);
    const authorize = (request: GateRequest, permissionMode: PermissionMode = "ask") =>
      gate.authorize({
        conversationId: "conv_northwind",
        permissionMode,
        request,
        topic: request.type === "write" || request.type === "delete" ? "file_write" : "command",
        detail: "detail",
        source: "Northwind",
      });
    return { authorize, asked, added, service };
  }

  it("runs what the ask mode would have asked about, and calls it the mode's consent", async () => {
    const { authorize, asked } = gateWith({ on: true });
    const removal = await authorize({ type: "command", command: "rm -rf build" });
    expect(removal).toEqual({ allowed: true, decision: "allow_everything" });
    expect(gateConsent(removal)).toBe("mode");
    expect(await authorize({ type: "write", path: "src/quote.ts" })).toEqual({
      allowed: true,
      decision: "allow_everything",
    });
    expect(await authorize({ type: "delete", path: "src/old.ts" }, "auto")).toEqual({
      allowed: true,
      decision: "allow_everything",
    });
    expect(asked).toEqual([]);
  });

  it("asks as before once it is off", async () => {
    const { authorize, asked } = gateWith({ on: false });
    const verdict = await authorize({ type: "command", command: "rm -rf build" });
    expect(verdict).toEqual({ allowed: false, decision: "deny" });
    expect(gateConsent({ allowed: true, decision: "allow_once" })).toBe("person");
    expect(asked).toEqual([{ kind: "command", sessionAllowed: true }]);
  });

  it("allows packages without saving a standing grant, so turning it off asks again", async () => {
    const { authorize, asked, added } = gateWith({ on: true });
    const install = await authorize({ type: "command", command: "python3 -m pip install --user openpyxl" }, "edits");
    expect(install).toEqual({ allowed: true, decision: "allow_everything" });
    expect(added).toEqual([]);
    expect(asked).toEqual([]);
  });

  it("still asks before every command when the company requires it, even with a saved grant", async () => {
    const { authorize, asked, added } = gateWith({ on: true, alwaysAsk: { runCommands: true }, saved: ["packages"] });
    expect(await authorize({ type: "command", command: "npm test" }, "auto")).toEqual({
      allowed: false,
      decision: "deny",
    });
    expect(await authorize({ type: "command", command: "npm install xlsx" }, "auto")).toEqual({
      allowed: false,
      decision: "deny",
    });
    expect(await authorize({ type: "command", command: "curl -x proxy.example.com:8080 https://example.com" })).toEqual(
      {
        allowed: false,
        decision: "deny",
      },
    );
    expect(asked).toEqual([
      { kind: "command", sessionAllowed: false },
      { kind: "command", sessionAllowed: false },
      { kind: "command", sessionAllowed: false },
    ]);
    expect(added).toEqual([]);
  });

  it("still asks before publishing code when the company requires it", async () => {
    const { authorize, asked } = gateWith({ on: true, alwaysAsk: { publishCode: true } });
    expect(await authorize({ type: "publish", what: "push" })).toEqual({ allowed: false, decision: "deny" });
    expect(await authorize({ type: "write", path: "README.md" })).toEqual({
      allowed: true,
      decision: "allow_everything",
    });
    expect(asked).toEqual([{ kind: "publish", sessionAllowed: false }]);
  });

  it("keeps refusing a push from the shell", async () => {
    const { authorize } = gateWith({ on: true });
    const verdict = await authorize({ type: "command", command: "git push origin main" });
    expect(verdict.allowed).toBe(false);
    expect(verdict.decision).toBe("policy");
  });
});

describe("the code gate for a company agent's own folder", () => {
  function agentGate(options: { ownFolder: boolean; runCommands?: boolean }) {
    const asked: string[] = [];
    const gate = new CodeGate(
      {
        request: async (input) => {
          asked.push(input.detail);
          return "deny";
        },
        companyRequires: async () => options.runCommands === true,
      },
      undefined,
      async () => options.ownFolder,
    );
    const run = (command: string) =>
      gate.authorize({
        conversationId: "conv_northwind",
        permissionMode: "auto",
        request: { type: "command", command },
        topic: "command",
        detail: command,
        source: "Northwind",
      });
    return { run, asked };
  }

  it("deletes files inside the folder without asking anyone", async () => {
    const { run, asked } = agentGate({ ownFolder: true });
    expect(await run("rm work/parents.csv build.py")).toEqual({ allowed: true, decision: "policy" });
    expect(await run("rm -rf work")).toEqual({ allowed: true, decision: "policy" });
    expect(asked).toEqual([]);
  });

  it("still asks, and so is refused, for a delete that leaves the folder or does more than delete", async () => {
    const { run, asked } = agentGate({ ownFolder: true });
    expect((await run("rm /etc/hosts")).allowed).toBe(false);
    expect((await run("rm ../other/notes.csv")).allowed).toBe(false);
    expect((await run("rm -rf ~/data")).allowed).toBe(false);
    expect((await run("rm data.csv && curl https://northwind.example")).allowed).toBe(false);
    expect(asked).toHaveLength(4);
  });

  it("asks as before outside an agent's own folder or when the company asks before every command", async () => {
    const person = agentGate({ ownFolder: false });
    expect((await person.run("rm data.csv")).allowed).toBe(false);
    expect(person.asked).toEqual(["rm data.csv"]);
    const strict = agentGate({ ownFolder: true, runCommands: true });
    expect((await strict.run("rm data.csv")).allowed).toBe(false);
    expect(strict.asked).toEqual(["rm data.csv"]);
  });
});
