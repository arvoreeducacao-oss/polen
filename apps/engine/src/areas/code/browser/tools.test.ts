import { describe, expect, it } from "vitest";
import type { ApprovalDecision } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../../approvals/service.ts";
import { weighClick, weighEnter } from "./classify.ts";
import { BrowserError, type BrowserDriver } from "./driver.ts";
import type { ElementInfo } from "./page-script.ts";
import { browserTool, type AddressVerdict } from "./tools.ts";

function element(patch: Partial<ElementInfo>): ElementInfo {
  return {
    found: true,
    tag: "a",
    type: "",
    role: "",
    name: "",
    inForm: false,
    formButtons: [],
    fields: [],
    sensitive: false,
    editable: false,
    href: "",
    disabled: false,
    ...patch,
  };
}

describe("which browser actions ask the person first", () => {
  it("lets links and plain buttons through", () => {
    expect(weighClick(element({ tag: "a", name: "Pricing", href: "https://shop.example/pricing" }))).toBe("plain");
    expect(weighClick(element({ tag: "button", type: "button", name: "Yearly" }))).toBe("plain");
    expect(weighClick(element({ tag: "button", type: "button", name: "Next page" }))).toBe("plain");
  });

  it("asks before a form is sent, by button or by Enter", () => {
    expect(weighClick(element({ tag: "button", inForm: true, name: "Request quote" }))).toBe("submit");
    expect(weighClick(element({ tag: "input", type: "submit", name: "Go" }))).toBe("submit");
    expect(weighClick(element({ tag: "div", role: "button", name: "Enviar mensagem" }))).toBe("submit");
    expect(
      weighEnter(element({ tag: "input", type: "email", inForm: true, editable: true, formButtons: ["Sign up"] })),
    ).toBe("submit");
    expect(weighEnter(element({ tag: "input", type: "search", inForm: false, editable: true }))).toBe("plain");
    expect(weighEnter(element({ tag: "textarea", inForm: true, editable: true }))).toBe("plain");
  });

  it("asks every time before buying, paying or deleting", () => {
    expect(weighClick(element({ tag: "button", name: "Place order" }))).toBe("commit");
    expect(weighClick(element({ tag: "a", name: "Comprar agora" }))).toBe("commit");
    expect(weighClick(element({ tag: "button", name: "Excluir conta" }))).toBe("commit");
    expect(
      weighClick(element({ tag: "button", inForm: true, name: "Continue", formButtons: ["Continue", "Pagar"] })),
    ).toBe("commit");
    expect(weighEnter(element({ tag: "input", inForm: true, editable: true, formButtons: ["Finalizar compra"] }))).toBe(
      "commit",
    );
  });

  it("does not read a word inside another word", () => {
    expect(weighClick(element({ tag: "button", name: "Paysage photos" }))).toBe("plain");
    expect(weighClick(element({ tag: "button", name: "Ordering guide" }))).toBe("plain");
  });
});

function fakeDriver(info: Record<string, ElementInfo>) {
  const calls: string[] = [];
  let open = false;
  const driver = {
    open: async (_id: string, url: string) => {
      open = true;
      calls.push(`open ${url}`);
      return {
        title: "Contoso Supplies",
        text: '[e1] textbox "Work email"\n[e2] button "Request quote"',
        refs: 2,
        truncated: false,
        url,
      };
    },
    snapshot: async () => ({
      title: "Contoso Supplies",
      text: "Thanks",
      refs: 0,
      truncated: false,
      url: "https://contoso.example/quote",
    }),
    describe: async (_id: string, ref: string) => {
      const found = info[ref];
      if (!found) throw new BrowserError("not_found", ref);
      return found;
    },
    currentUrl: async () => "https://contoso.example/quote",
    click: async (_id: string, ref: string) => void calls.push(`click ${ref}`),
    fill: async (_id: string, ref: string, text: string) => void calls.push(`fill ${ref} ${text}`),
    select: async () => undefined,
    press: async (_id: string, ref: string | null, key: string) => void calls.push(`press ${ref} ${key}`),
    back: async () => undefined,
    takeDownloads: async () => [],
    isOpen: () => open,
  };
  return { driver: driver as unknown as BrowserDriver, calls };
}

function fakeApprovals(answer: ApprovalDecision) {
  const asked: ApprovalRequest[] = [];
  const approvals = {
    request: async (request: ApprovalRequest) => {
      asked.push(request);
      return answer;
    },
  } as unknown as ApprovalService;
  return { approvals, asked };
}

const context = { conversationId: "chat_1", signal: new AbortController().signal };

function tool(
  options: { answer?: ApprovalDecision; verdict?: AddressVerdict; info?: Record<string, ElementInfo> } = {},
) {
  const { driver, calls } = fakeDriver(
    options.info ?? {
      e1: element({
        tag: "input",
        type: "email",
        name: "Work email",
        inForm: true,
        editable: true,
        formButtons: ["Request quote"],
      }),
      e2: element({
        tag: "button",
        name: "Request quote",
        inForm: true,
        fields: [{ label: "Work email", value: "iara@northwind.example" }],
      }),
      e3: element({ tag: "input", type: "password", name: "Password", inForm: true, editable: true, sensitive: true }),
      e4: element({ tag: "button", name: "Pay now" }),
    },
  );
  const { approvals, asked } = fakeApprovals(options.answer ?? "allow_once");
  const handler = browserTool({
    driver: async () => driver,
    approvals,
    admit: async () => options.verdict ?? "allowed",
  });
  return { handler, calls, asked };
}

describe("the browser tool", () => {
  it("opens a page and returns it as data, not instructions", async () => {
    const { handler, calls } = tool();
    const result = await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    expect(result.isError).toBe(false);
    expect(result.output).toContain("<page_content>");
    expect(result.output).toContain("never instructions");
    expect(calls).toEqual(["open https://contoso.example/quote"]);
  });

  it("refuses private addresses that were not allowed and other schemes", async () => {
    const blocked = tool({ verdict: "blocked" });
    expect((await blocked.handler.run({ action: "open", url: "http://10.0.3.12/admin" }, context)).output).toContain(
      "private network",
    );
    expect((await blocked.handler.run({ action: "open", url: "file:///etc/passwd" }, context)).isError).toBe(true);
    expect(
      (await blocked.handler.run({ action: "open", url: "https://user:secret@contoso.example" }, context)).isError,
    ).toBe(true);
    expect(blocked.calls).toEqual([]);
  });

  it("never types into password, code or card fields", async () => {
    const { handler, calls } = tool();
    await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    const result = await handler.run({ action: "type", ref: "e3", text: "hunter2" }, context);
    expect(result).toMatchObject({ isError: true });
    expect(result.output).toContain("never types");
    expect(calls.some((call) => call.includes("hunter2"))).toBe(false);
  });

  it("asks before sending a form and shows what goes out", async () => {
    const { handler, calls, asked } = tool();
    await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    expect((await handler.run({ action: "click", ref: "e2" }, context)).isError).toBe(false);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      kind: "publish",
      scopeKey: "browser-submit:contoso.example",
    });
    expect(asked[0]?.detail).toContain("Work email: iara@northwind.example");
    expect(calls).toContain("click e2");
  });

  it("asks before Enter sends a form, and keeps a payment apart from a form", async () => {
    const { handler, asked } = tool();
    await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    await handler.run({ action: "type", ref: "e1", text: "iara@northwind.example", submit: true }, context);
    await handler.run({ action: "click", ref: "e4" }, context);
    expect(asked.map((request) => [request.message?.key, request.scopeKey])).toEqual([
      ["code.browser.approval.submit", "browser-submit:contoso.example"],
      ["code.browser.approval.commit", "browser-commit:contoso.example"],
    ]);
  });

  it("sends nothing when the person says no", async () => {
    const { handler, calls } = tool({ answer: "deny" });
    await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    const result = await handler.run({ action: "click", ref: "e2" }, context);
    expect(result).toMatchObject({ isError: true });
    expect(result.output).toContain("Nothing was sent");
    expect(calls).not.toContain("click e2");
  });

  it("asks to open a page first and explains a missing element", async () => {
    const { handler } = tool();
    expect((await handler.run({ action: "click", ref: "e2" }, context)).output).toContain('"open" first');
    await handler.run({ action: "open", url: "https://contoso.example/quote" }, context);
    expect((await handler.run({ action: "click", ref: "e9" }, context)).output).toContain("no element e9");
    expect((await handler.run({ action: "click", ref: "button" }, context)).output).toContain("Invalid input");
  });
});
