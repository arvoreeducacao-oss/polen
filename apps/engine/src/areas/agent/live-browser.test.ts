import { describe, expect, it } from "vitest";
import { withheldFromAgent } from "./index.ts";
import { AgentLiveBrowser, type LiveBrowserDriver } from "./live-browser.ts";
import { AgentError } from "./service.ts";

function fakeDriver(open: string[]) {
  const calls: string[] = [];
  const driver: LiveBrowserDriver = {
    openConversations: () => open,
    frame: async (id) => ({
      image: Buffer.from(`frame-${id}`),
      url: "https://northwind.example/orders",
      title: "Orders",
    }),
    clickAt: async (id, x, y) => void calls.push(`click ${id} ${x},${y}`),
    typeText: async (id, text) => void calls.push(`type ${id} ${text}`),
    pressKey: async (id, key) => void calls.push(`key ${id} ${key}`),
    scroll: async (id, dy) => void calls.push(`scroll ${id} ${dy}`),
  };
  return { driver, calls };
}

function live(open: string[], owned: string[]) {
  const { driver, calls } = fakeDriver(open);
  const stopped: string[] = [];
  const browser = new AgentLiveBrowser({
    driver: async () => driver,
    owns: async (id) => owned.includes(id),
    stop: async (id) => void stopped.push(id),
  });
  return { browser, calls, stopped };
}

describe("agent live browser", () => {
  it("lists only the agent's open browser sessions", async () => {
    const { browser } = live(["agent-home", "other-chat"], ["agent-home"]);
    expect(await browser.sessions()).toEqual([{ conversationId: "agent-home", held: false }]);
  });

  it("returns no sessions when the browser never started", async () => {
    const browser = new AgentLiveBrowser({
      driver: async () => null,
      owns: async () => true,
      stop: async () => undefined,
    });
    expect(await browser.sessions()).toEqual([]);
  });

  it("serves the current page as a jpeg data url", async () => {
    const { browser } = live(["agent-home"], ["agent-home"]);
    const frame = await browser.frame("agent-home");
    expect(frame.image.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(frame.url).toBe("https://northwind.example/orders");
    expect(frame.held).toBe(false);
  });

  it("refuses the browser of a conversation that is not the agent's", async () => {
    const { browser } = live(["other-chat"], []);
    await expect(browser.frame("other-chat")).rejects.toBeInstanceOf(AgentError);
    await expect(browser.hold("other-chat")).rejects.toBeInstanceOf(AgentError);
  });

  it("takes over by stopping the agent, then forwards the person's input", async () => {
    const { browser, calls, stopped } = live(["agent-home"], ["agent-home"]);
    await expect(browser.input("agent-home", { kind: "click", x: 10, y: 20 })).rejects.toMatchObject({
      code: "not_held",
    });
    await browser.hold("agent-home");
    expect(stopped).toEqual(["agent-home"]);
    await browser.input("agent-home", { kind: "click", x: 10, y: 20 });
    await browser.input("agent-home", { kind: "text", text: "Northwind" });
    await browser.input("agent-home", { kind: "key", key: "Enter" });
    await browser.input("agent-home", { kind: "scroll", dy: 300 });
    expect(calls).toEqual([
      "click agent-home 10,20",
      "type agent-home Northwind",
      "key agent-home Enter",
      "scroll agent-home 300",
    ]);
    expect((await browser.sessions())[0]?.held).toBe(true);
    await browser.release("agent-home");
    expect(browser.isHeld("agent-home")).toBe(false);
    await expect(browser.input("agent-home", { kind: "key", key: "Enter" })).rejects.toMatchObject({
      code: "not_held",
    });
  });

  it("keeps the person's own browser away from the agent", () => {
    expect(withheldFromAgent("user_browser_open")).toBe(true);
    expect(withheldFromAgent("user_browser_setup")).toBe(true);
    expect(withheldFromAgent("browser")).toBe(false);
  });
});
