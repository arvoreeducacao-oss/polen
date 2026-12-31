import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultCompanyPolicies, type Approval, type CompanyPolicies } from "@polen/shared";
import { CodeGate } from "../areas/code/gate.ts";
import { StreamHub } from "../chat/stream-hub.ts";
import { openDatabase, type DatabaseHandle } from "../db/client.ts";
import { ApprovalService, allowForGood, type ApprovalRequest } from "./service.ts";

const request: ApprovalRequest = {
  conversationId: "conv_northwind",
  messageId: null,
  kind: "tool",
  title: "Send the weekly report",
  detail: "{}",
  source: "Northwind mail",
  scopeKey: "mail.send",
};

function memoryStanding() {
  const kept = new Map<string, { label: string; kind: string; conversationId: string }>();
  return {
    kept,
    has: async (subject: string) => kept.has(subject),
    remember: async (subject: string, label: string, kind: string, conversationId: string) =>
      void kept.set(subject, { label, kind, conversationId }),
  };
}

describe("ApprovalService", () => {
  let handle: DatabaseHandle;
  let service: ApprovalService;

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
    service = new ApprovalService({ db: handle.db, hub: new StreamHub() });
  });

  afterEach(() => handle.close());

  it("accepts a decision made while the request is being announced", async () => {
    service.onChange((approval) => {
      if (approval.status === "pending") void service.decide(approval.id, "allow_once");
    });
    await expect(service.request(request)).resolves.toBe("allow_once");
  });

  it("lets the person pick a service's always choice for good", async () => {
    const choices = [
      { value: "ALLOW_ONCE", label: "Allow once" },
      { value: "ALLOW_TOOL_ALWAYS", label: "Always allow this tool" },
    ];
    const chosen = service.choose(request, choices);
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    const [pending] = await service.listPending();
    const always = allowForGood(pending as Approval);
    expect(always).toEqual({ decision: "allow_once", choice: "ALLOW_TOOL_ALWAYS" });
    await service.decide(pending!.id, always!.decision, always!.choice);
    await expect(chosen).resolves.toBe("ALLOW_TOOL_ALWAYS");
  });

  it("expires a pending request when its signal aborts", async () => {
    const controller = new AbortController();
    const decision = service.request(request, controller.signal);
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    controller.abort();
    await expect(decision).resolves.toBe("deny");
    expect(await service.listPending()).toEqual([]);
  });

  it("still hands the decision to the waiting request when saving it fails", async () => {
    const decision = service.request(request);
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    const [pending] = await service.listPending();
    vi.spyOn(handle.db, "update").mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    await expect(service.decide(pending?.id ?? "", "allow_once")).rejects.toThrow("disk full");
    await expect(decision).resolves.toBe("allow_once");
    expect(await service.listPending()).toEqual([]);
  });

  it("keeps the translatable message of a request", async () => {
    const message = { key: "work.image.approval", params: { model: "image-1", cost: "$0.04" } };
    let seen: unknown = null;
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      seen = approval.message;
      void service.decide(approval.id, "allow_once");
    });
    await service.request({ ...request, message });
    expect(seen).toEqual(message);
    const [stored] = await service.listForConversation(request.conversationId);
    expect(stored?.message).toEqual(message);
  });

  it("offers allow, allow in this chat, always allow and deny, and remembers each at its level", async () => {
    const standing = memoryStanding();
    const service = new ApprovalService({ db: handle.db, hub: new StreamHub(), standing });
    const answers: ("allow_session" | "allow_always")[] = ["allow_session", "allow_always"];
    const offered: [boolean, boolean | undefined][] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      offered.push([approval.sessionAllowed === true, approval.alwaysAllowed === true]);
      void service.decide(approval.id, answers.shift() ?? "deny");
    });
    await expect(service.request(request)).resolves.toBe("allow_session");
    await expect(service.request(request)).resolves.toBe("allow_session");
    await expect(service.request({ ...request, conversationId: "conv_other" })).resolves.toBe("allow_always");
    await expect(service.request({ ...request, conversationId: "conv_third" })).resolves.toBe("allow_always");
    expect(offered).toEqual([
      [true, true],
      [true, true],
    ]);
    expect([...standing.kept]).toEqual([
      ["mail.send", { label: "Send the weekly report", kind: "tool", conversationId: "conv_other" }],
    ]);
  });

  it("lets a company rule decide before the person, and asks once at a time when it says ask", async () => {
    const standing = memoryStanding();
    await standing.remember("mail.send", "Send the weekly report", "tool", "conv_northwind");
    const service = new ApprovalService({ db: handle.db, hub: new StreamHub(), standing });
    const offered: [boolean, boolean | undefined][] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      offered.push([approval.sessionAllowed === true, approval.alwaysAllowed === true]);
      void service.decide(approval.id, "allow_always");
    });
    await expect(service.request({ ...request, company: "allow" })).resolves.toBe("allow_once");
    await expect(service.request({ ...request, company: "deny" })).resolves.toBe("deny");
    await expect(service.request(request)).resolves.toBe("allow_always");
    expect(offered).toEqual([]);
    await expect(service.request({ ...request, company: "ask" })).resolves.toBe("allow_once");
    expect(offered).toEqual([[false, false]]);
  });

  it("uses the caller's own rule and memory instead of the person's list", async () => {
    const standing = memoryStanding();
    const service = new ApprovalService({ db: handle.db, hub: new StreamHub(), standing });
    const remembered: string[] = [];
    service.onChange((approval) => {
      if (approval.status === "pending") void service.decide(approval.id, "allow_always");
    });
    const own = { ...request, remember: async () => void remembered.push("own") };
    await expect(service.request({ ...own, person: "allow" })).resolves.toBe("allow_always");
    await expect(service.request({ ...own, person: "deny" })).resolves.toBe("deny");
    expect(remembered).toEqual([]);
    await expect(service.request({ ...own, person: null })).resolves.toBe("allow_always");
    expect(remembered).toEqual(["own"]);
    expect(standing.kept.size).toBe(0);
  });

  it("always asks, with no always option, when the caller says the action must be seen first", async () => {
    const forced = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      allowEverything: async () => true,
      agentRule: async (asked) => (asked.conversationId === "conv_agent" ? { rule: "ask", place: null } : null),
    });
    const offered: [boolean, boolean][] = [];
    forced.onChange((approval) => {
      if (approval.status !== "pending") return;
      offered.push([approval.sessionAllowed === true, approval.alwaysAllowed === true]);
      void forced.decide(approval.id, "allow_once");
    });
    const reply = { ...request, conversationId: "conv_agent", person: "allow" as const };
    await expect(forced.request(reply)).resolves.toBe("allow_once");
    await expect(forced.request({ ...reply, company: "allow" })).resolves.toBe("allow_once");
    expect(offered).toEqual([
      [false, false],
      [false, false],
    ]);
    await expect(forced.request({ ...reply, person: "deny" })).resolves.toBe("deny");
    await expect(forced.request({ ...reply, conversationId: "conv_other" })).resolves.toBe("allow_always");
    expect(offered).toHaveLength(2);
  });

  it("lets the caller allow an action it would ask for, offers the place on the card and keeps the company and the person's no first", async () => {
    const place = { connector: "company-mcp:chat", channelId: "C0RELEASES", name: null };
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      agentRule: async (asked) =>
        asked.detail === "picked" ? { rule: "allow" } : asked.detail === "{}" ? { rule: "ask", place } : null,
    });
    const agentCall = { ...request, conversationId: "conv_agent", person: "ask" as const };
    await expect(service.request({ ...agentCall, detail: "picked" })).resolves.toBe("allow_always");
    await expect(service.request({ ...agentCall, detail: "picked", person: "deny" })).resolves.toBe("deny");
    await expect(service.request({ ...agentCall, detail: "picked", company: "deny" })).resolves.toBe("deny");
    expect(await service.listPending()).toEqual([]);

    const companyAsks = service.request({ ...agentCall, detail: "picked", company: "ask" });
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    const [companyCard] = await service.listPending();
    expect(companyCard?.place ?? null).toBeNull();
    await service.decide(companyCard?.id ?? "", "allow_once");
    await expect(companyAsks).resolves.toBe("allow_once");

    const asked = service.request(agentCall);
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    const [card] = await service.listPending();
    expect(card?.place).toEqual(place);
    expect((await service.listForConversation("conv_agent")).find((row) => row.id === card?.id)?.place).toEqual(place);
    await service.decide(card?.id ?? "", "allow_once");
    await expect(asked).resolves.toBe("allow_once");
    expect((await service.listForConversation("conv_agent")).find((row) => row.id === card?.id)?.place).toBeNull();
  });

  it("denies at once when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const announced: string[] = [];
    service.onChange((approval) => announced.push(approval.status));
    await expect(service.request(request, controller.signal)).resolves.toBe("deny");
    expect(announced).not.toContain("pending");
    expect(await service.listPending()).toEqual([]);
  });
});

describe("allowForGood", () => {
  const card = (overrides: Partial<Approval>): Approval =>
    ({
      id: "apr_1",
      conversationId: "conv_northwind",
      messageId: null,
      kind: "tool",
      title: "Search email threads",
      detail: "",
      source: "Mail",
      status: "pending",
      decision: null,
      sessionAllowed: false,
      createdAt: "2026-12-21T11:00:00Z",
      ...overrides,
    }) as Approval;

  it("offers good only where the card already offers it on screen", () => {
    expect(allowForGood(card({}))).toBeNull();
    expect(allowForGood(card({ alwaysAllowed: true }))).toEqual({ decision: "allow_always" });
    expect(
      allowForGood(card({ alwaysAllowed: true, place: { kind: "channel", id: "C1", name: "sales" } as never })),
    ).toBeNull();
    expect(allowForGood(card({ choices: [{ value: "ALLOW_ONCE", label: "Once" }] }))).toBeNull();
    expect(allowForGood(card({ kind: "connector", alwaysAllowed: true }))).toBeNull();
  });
});

describe("approvals the company always wants", () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
  });

  afterEach(() => handle.close());

  const policies = (alwaysAsk: Partial<CompanyPolicies["alwaysAsk"]>) => async () => ({
    ...defaultCompanyPolicies,
    alwaysAsk: { publishCode: false, sendMessages: false, runCommands: false, ...alwaysAsk },
  });

  it("asks again every time for a command once the company requires it, ignoring a grant for the session", async () => {
    let runCommands = false;
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: async () => await policies({ runCommands })(),
    });
    service.onChange((approval) => {
      if (approval.status === "pending") void service.decide(approval.id, "allow_session");
    });
    const command = { ...request, kind: "command" as const, scopeKey: "npm test" };
    expect(await service.request(command)).toBe("allow_session");
    runCommands = true;
    const decisions: string[] = [];
    service.onChange((approval) => {
      if (approval.status === "pending") decisions.push(String(approval.sessionAllowed));
    });
    expect(await service.request(command)).toBe("allow_once");
    expect(decisions).toEqual(["false"]);
    expect(await service.companyRequires("runCommands")).toBe(true);
    expect(await service.companyRequires("sendMessages")).toBe(false);
  });

  it("keeps other kinds as they were, and reads no company as nothing required", async () => {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: policies({ runCommands: true }),
    });
    const seen: boolean[] = [];
    service.onChange((approval) => {
      if (approval.status === "pending") {
        seen.push(approval.sessionAllowed);
        void service.decide(approval.id, "allow_once");
      }
    });
    await service.request(request);
    expect(seen).toEqual([true]);
    const failing = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: async () => {
        throw new Error("unavailable");
      },
    });
    expect(await failing.companyRequires("publishCode")).toBe(false);
    expect(await new ApprovalService({ db: handle.db, hub: new StreamHub() }).companyRequires("publishCode")).toBe(
      false,
    );
  });

  it("makes the code gate ask before a command that the auto mode would have run", async () => {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: policies({ runCommands: true }),
    });
    const asked: { kind: string; sessionAllowed: boolean }[] = [];
    service.onChange((approval) => {
      if (approval.status === "pending") {
        asked.push({ kind: approval.kind, sessionAllowed: approval.sessionAllowed });
        void service.decide(approval.id, "deny");
      }
    });
    const gate = new CodeGate(service);
    const verdict = await gate.authorize({
      conversationId: "conv_northwind",
      permissionMode: "auto",
      request: { type: "command", command: "npm test" },
      topic: "command",
      detail: "npm test",
      source: "Moss",
    });
    expect(verdict.allowed).toBe(false);
    expect(asked).toEqual([{ kind: "command", sessionAllowed: false }]);
    const relaxed = new CodeGate(new ApprovalService({ db: handle.db, hub: new StreamHub(), policies: policies({}) }));
    expect(
      (
        await relaxed.authorize({
          conversationId: "conv_northwind",
          permissionMode: "auto",
          request: { type: "command", command: "npm test" },
          topic: "command",
          detail: "npm test",
          source: "Moss",
        })
      ).decision,
    ).toBe("policy");
  });

  it("remembers an always choice by kind of command and stops asking in any chat", async () => {
    const saved: string[] = [];
    const grants = {
      list: async () => [...saved] as ("packages" | "code")[],
      add: async (added: string[]) => void saved.push(...added),
    };
    const service = new ApprovalService({ db: handle.db, hub: new StreamHub(), policies: policies({}) });
    const gate = new CodeGate(service, grants);
    const asked: { key: string | undefined; always: boolean | undefined; session: boolean }[] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push({ key: approval.message?.key, always: approval.alwaysAllowed, session: approval.sessionAllowed });
      void service.decide(approval.id, "allow_always");
    });
    const install = (conversationId: string) =>
      gate.authorize({
        conversationId,
        permissionMode: "edits",
        request: { type: "command", command: "python3 -m pip install --user openpyxl" },
        topic: "command",
        detail: "python3 -m pip install --user openpyxl",
        source: "Northwind",
      });
    expect((await install("conv_first")).decision).toBe("allow_always");
    expect(saved).toEqual(["packages"]);
    expect(asked).toEqual([{ key: "code.approval.packages", always: true, session: true }]);
    expect((await install("conv_second")).decision).toBe("policy");
    expect(asked).toHaveLength(1);
  });

  it("drops a saved always choice when the company asks before every command", async () => {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: policies({ runCommands: true }),
    });
    const asked: { always: boolean | undefined; session: boolean }[] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push({ always: approval.alwaysAllowed, session: approval.sessionAllowed });
      void service.decide(approval.id, "allow_always");
    });
    const saved: string[] = [];
    const gate = new CodeGate(service, {
      list: async () => ["packages"],
      add: async (added) => void saved.push(...added),
    });
    const verdict = await gate.authorize({
      conversationId: "conv_northwind",
      permissionMode: "auto",
      request: { type: "command", command: "npm install xlsx" },
      topic: "command",
      detail: "npm install xlsx",
      source: "Northwind",
    });
    expect(verdict.decision).toBe("allow_once");
    expect(asked).toEqual([{ always: false, session: false }]);
    expect(saved).toEqual([]);
  });
});

describe("allow everything", () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
  });

  afterEach(() => handle.close());

  const policies = (alwaysAsk: Partial<CompanyPolicies["alwaysAsk"]>) => async () => ({
    ...defaultCompanyPolicies,
    alwaysAsk: { publishCode: false, sendMessages: false, runCommands: false, ...alwaysAsk },
  });

  function serviceWith(options: { on: () => boolean; alwaysAsk?: Partial<CompanyPolicies["alwaysAsk"]> }) {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      policies: policies(options.alwaysAsk ?? {}),
      allowEverything: async () => options.on(),
    });
    const asked: { kind: string; sessionAllowed: boolean }[] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push({ kind: approval.kind, sessionAllowed: approval.sessionAllowed });
      void service.decide(approval.id, "allow_once");
    });
    return { service, asked };
  }

  it("allows without asking while it is on, and asks again once it is off", async () => {
    let on = true;
    const { service, asked } = serviceWith({ on: () => on });
    const allowedByMode: string[] = [];
    const tracked = { ...request, onAllowEverything: () => void allowedByMode.push(request.scopeKey) };
    await expect(service.request(tracked)).resolves.toBe("allow_once");
    expect(asked).toEqual([]);
    expect(allowedByMode).toEqual(["mail.send"]);
    expect(await service.listPending()).toEqual([]);
    on = false;
    await expect(service.request(tracked)).resolves.toBe("allow_once");
    expect(asked).toEqual([{ kind: "tool", sessionAllowed: true }]);
    expect(allowedByMode).toEqual(["mail.send"]);
  });

  it("records what it allowed apart from what the person clicked", async () => {
    let on = true;
    const { service } = serviceWith({ on: () => on });
    await service.request({ ...request, title: "Send the weekly report on its own" });
    on = false;
    await service.request({ ...request, title: "Send the weekly report after a click" });
    const stored = await service.listForConversation(request.conversationId);
    const byTitle = Object.fromEntries(stored.map((approval) => [approval.title, approval]));
    expect(byTitle["Send the weekly report on its own"]).toMatchObject({
      status: "allowed",
      decision: "allow_once",
      decidedBy: "allow_everything",
    });
    expect(byTitle["Send the weekly report after a click"]).toMatchObject({
      status: "allowed",
      decision: "allow_once",
      decidedBy: "person",
    });
  });

  it("still asks when the company always wants to be asked", async () => {
    const { service, asked } = serviceWith({
      on: () => true,
      alwaysAsk: { runCommands: true, publishCode: true },
    });
    await service.request({ ...request, kind: "command", scopeKey: "npm test" });
    await service.request({ ...request, kind: "publish", scopeKey: "publish:push", company: "allow" });
    await service.request({ ...request, company: "ask" });
    expect(asked).toEqual([
      { kind: "command", sessionAllowed: false },
      { kind: "publish", sessionAllowed: false },
      { kind: "tool", sessionAllowed: false },
    ]);
  });

  it("still denies what the company or the person blocked", async () => {
    const { service, asked } = serviceWith({ on: () => true });
    await expect(service.request({ ...request, company: "deny" })).resolves.toBe("deny");
    await expect(service.request({ ...request, person: "deny" })).resolves.toBe("deny");
    expect(asked).toEqual([]);
    expect(await service.listForConversation(request.conversationId)).toEqual([]);
  });

  it("still asks to connect an account and for anything that needs the person", async () => {
    const service = new ApprovalService({ db: handle.db, hub: new StreamHub(), allowEverything: async () => true });
    const asked: string[] = [];
    service.onChange((approval) => {
      if (approval.status !== "pending") return;
      asked.push(approval.kind);
      void (approval.kind === "connector"
        ? service.settleConnector(approval.id, "allow_once")
        : service.decide(approval.id, "allow_once"));
    });
    await expect(
      service.request({ ...request, kind: "connector", scopeKey: "connect:blocked", company: "deny" }),
    ).resolves.toBe("deny");
    await service.request({ ...request, kind: "connector", scopeKey: "connect:mail", company: "allow" });
    await service.request({ ...request, scopeKey: "user-browser-link", needsPerson: true });
    expect(asked).toEqual(["connector", "tool"]);
  });

  it("asks when the setting cannot be read", async () => {
    const service = new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      allowEverything: async () => {
        throw new Error("unavailable");
      },
    });
    service.onChange((approval) => {
      if (approval.status === "pending") void service.decide(approval.id, "deny");
    });
    await expect(service.request(request)).resolves.toBe("deny");
  });
});

describe("a call that waits with the person", () => {
  const mail: ApprovalRequest = {
    conversationId: "conv_agent",
    messageId: null,
    kind: "tool",
    title: "Mail · Send",
    detail: "{}",
    source: "Mail",
    scopeKey: "mcp:mail:send",
  };
  const call = { conversationId: "conv_agent", tool: "mail__send", input: { to: "ana@example.com" }, ownRun: true };
  const permission: ApprovalRequest = {
    ...mail,
    title: "Read what comes from outside the company in Mail",
    scopeKey: "mcp:mail:outside_reads",
    permission: true,
    needsPerson: true,
  };
  let handle: DatabaseHandle;
  let standing: ReturnType<typeof memoryStanding>;
  let service: ApprovalService;
  const start = () =>
    new ApprovalService({
      db: handle.db,
      hub: new StreamHub(),
      standing,
      ownRunWaitMs: 20,
      allowEverything: async () => false,
    });

  beforeEach(async () => {
    handle = await openDatabase({ memory: true });
    standing = memoryStanding();
    service = start();
  });

  afterEach(() => handle.close());

  it("lets the agent go on at once, and keeps one card for the same call", async () => {
    const first = await service.duringCall(call, () => service.request(mail));
    expect(first).toEqual({ result: "deny", standing: "parked" });
    const again = await service.duringCall(call, () => service.request(mail));
    expect(again.standing).toBe("parked");
    const other = { ...call, input: { to: "bruno@example.com" } };
    await service.duringCall(other, () => service.request(mail));
    expect(await service.listPending()).toHaveLength(2);
    expect(service.hasPending()).toBe(false);
  });

  it("keeps the card over a restart, and hands over exactly what was approved", async () => {
    await service.duringCall(call, () => service.request(mail));
    const restarted = start();
    await restarted.expireLeftovers();
    const [card] = await restarted.listPending();
    expect(card).toMatchObject({ title: "Mail · Send", status: "pending", alwaysAllowed: false });
    await restarted.decide(card!.id, "allow_once");
    const parked = await restarted.parked.get(card!.id);
    expect(parked).toMatchObject({ state: "approved", answer: "allowed", tool: "mail__send", input: call.input });
    expect(await restarted.parked.start(card!.id)).toBe(true);
    expect(await restarted.parked.start(card!.id)).toBe(false);
  });

  it("gives the approved call its ok once, and only for what the person saw", async () => {
    const granted = { ...call, grants: ["mcp:mail:send"] };
    expect(await service.duringCall(granted, () => service.request(mail))).toEqual({
      result: "allow_once",
      standing: null,
    });
    const remove = { ...mail, scopeKey: "mcp:mail:remove" };
    expect((await service.duringCall(granted, () => service.request(remove))).standing).toBe("parked");
    expect((await service.duringCall(granted, () => service.request({ ...mail, company: "deny" }))).result).toBe(
      "deny",
    );
    expect((await service.duringCall(granted, () => service.request({ ...mail, person: "deny" }))).result).toBe("deny");
  });

  it("asks for a permission once, remembers the yes for good and does not repeat a no in its own runs", async () => {
    const reads = [{ id: "t1" }, { id: "t2" }].map((input) =>
      service.duringCall({ ...call, tool: "mail__get", input }, () => service.request(permission)),
    );
    expect((await Promise.all(reads)).map((read) => read.standing)).toEqual(["permission", "permission"]);
    const [card] = await service.listPending();
    expect(await service.listPending()).toHaveLength(1);
    await service.decide(card!.id, "deny");
    expect((await service.duringCall(call, () => service.request(permission))).standing).toBe("refused");
    expect(await service.listPending()).toHaveLength(0);

    const asked = await service.duringCall({ ...call, ownRun: false }, () => service.request(permission));
    expect(asked.standing).toBe("permission");
    const [again] = await service.listPending();
    await service.decide(again!.id, "allow_always");
    expect([...standing.kept.keys()]).toEqual(["mcp:mail:outside_reads"]);
    expect(await service.duringCall(call, () => service.request(permission))).toEqual({
      result: "allow_always",
      standing: null,
    });
    expect(await service.parked.get(again!.id)).toMatchObject({ state: "settled", answer: "allowed" });
  });

  it("never turns a yes for now into a yes for good", async () => {
    await service.duringCall(call, () => service.request(permission));
    const restarted = start();
    await restarted.expireLeftovers();
    const [card] = await restarted.listPending();
    expect(await restarted.decide(card!.id, "allow_once")).toMatchObject({ decision: "allow_session" });
    expect(standing.kept.size).toBe(0);
    expect(await restarted.duringCall(call, () => restarted.request(permission))).toEqual({
      result: "allow_session",
      standing: null,
    });
    const later = start();
    expect((await later.duringCall(call, () => later.request(permission))).standing).toBe("permission");
  });

  it("leaves no card behind when the call cannot be kept, and keeps the card when the answer cannot", async () => {
    const add = vi.spyOn(service.parked, "add").mockRejectedValueOnce(new Error("disk full"));
    await expect(service.duringCall(call, () => service.request(mail))).rejects.toThrow("disk full");
    expect(add).toHaveBeenCalledOnce();
    expect(await service.listPending()).toEqual([]);

    await service.duringCall(call, () => service.request(mail));
    const [card] = await service.listPending();
    vi.spyOn(service.parked, "answer").mockRejectedValueOnce(new Error("disk full"));
    await expect(service.decide(card!.id, "allow_once")).rejects.toThrow("disk full");
    expect(await service.decide(card!.id, "allow_once")).toMatchObject({ status: "allowed" });
    expect(await service.parked.get(card!.id)).toMatchObject({ state: "approved" });
  });

  it("tells a card put off for later and one taken back from a no", async () => {
    await service.duringCall(call, () => service.request(mail));
    const [card] = await service.listPending();
    expect(await service.postpone(card!.id)).toMatchObject({ status: "denied" });
    expect(await service.parked.get(card!.id)).toMatchObject({ state: "settled", answer: "later" });
    await service.duringCall(call, () => service.request(mail));
    const [second] = await service.listPending();
    expect(await service.withdraw(second!.id)).toMatchObject({ status: "expired" });
    expect(await service.withdraw(second!.id)).toBeNull();
    expect(await service.parked.get(second!.id)).toMatchObject({ state: "settled", answer: "withdrawn" });
  });

  it("does not hold a run of the agent for a card only the person at the screen can answer", async () => {
    const question = { ...mail, kind: "question" as const, scopeKey: "question_1" };
    expect(await service.duringCall(call, () => service.request(question))).toEqual({
      result: "deny",
      standing: "unanswered",
    });
    expect(await service.listPending()).toHaveLength(0);
  });

  it("still waits outside the agent", async () => {
    const waiting = service.request(mail);
    await expect.poll(async () => (await service.listPending()).length).toBe(1);
    expect(service.hasPending()).toBe(true);
    const [card] = await service.listPending();
    await service.decide(card!.id, "allow_once");
    await expect(waiting).resolves.toBe("allow_once");
  });
});
