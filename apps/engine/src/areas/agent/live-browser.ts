import type { AgentBrowserFrame, AgentBrowserInput, AgentBrowserSession } from "@polen/shared";
import { AgentError } from "./service.ts";

export type LiveBrowserDriver = {
  openConversations: () => string[];
  frame: (conversationId: string) => Promise<{ image: Buffer; url: string; title: string } | null>;
  clickAt: (conversationId: string, x: number, y: number) => Promise<void>;
  typeText: (conversationId: string, text: string) => Promise<void>;
  pressKey: (conversationId: string, key: string) => Promise<void>;
  scroll: (conversationId: string, dy: number) => Promise<void>;
};

export type AgentLiveBrowserDeps = {
  driver: () => Promise<LiveBrowserDriver | null>;
  owns: (conversationId: string) => Promise<boolean>;
  stop: (conversationId: string) => Promise<void>;
};

export class AgentLiveBrowser {
  private readonly deps: AgentLiveBrowserDeps;
  private readonly held = new Set<string>();

  constructor(deps: AgentLiveBrowserDeps) {
    this.deps = deps;
  }

  isHeld(conversationId: string): boolean {
    return this.held.has(conversationId);
  }

  async sessions(): Promise<AgentBrowserSession[]> {
    const driver = await this.deps.driver();
    if (!driver) return [];
    const open = driver.openConversations();
    for (const id of [...this.held]) if (!open.includes(id)) this.held.delete(id);
    const owned: AgentBrowserSession[] = [];
    for (const conversationId of open) {
      if (await this.deps.owns(conversationId)) owned.push({ conversationId, held: this.held.has(conversationId) });
    }
    return owned;
  }

  private async ownedDriver(conversationId: string): Promise<LiveBrowserDriver> {
    if (!(await this.deps.owns(conversationId))) throw new AgentError("not_found", 404);
    const driver = await this.deps.driver();
    if (!driver || !driver.openConversations().includes(conversationId)) throw new AgentError("no_browser", 404);
    return driver;
  }

  async frame(conversationId: string): Promise<AgentBrowserFrame> {
    const driver = await this.ownedDriver(conversationId);
    const frame = await driver.frame(conversationId);
    if (!frame) throw new AgentError("no_browser", 404);
    return {
      image: `data:image/jpeg;base64,${frame.image.toString("base64")}`,
      url: frame.url,
      title: frame.title,
      held: this.held.has(conversationId),
    };
  }

  async hold(conversationId: string): Promise<void> {
    await this.ownedDriver(conversationId);
    await this.deps.stop(conversationId);
    this.held.add(conversationId);
  }

  async release(conversationId: string): Promise<void> {
    if (!(await this.deps.owns(conversationId))) throw new AgentError("not_found", 404);
    this.held.delete(conversationId);
  }

  async input(conversationId: string, input: AgentBrowserInput): Promise<void> {
    const driver = await this.ownedDriver(conversationId);
    if (!this.held.has(conversationId)) throw new AgentError("not_held", 409);
    if (input.kind === "click") await driver.clickAt(conversationId, input.x, input.y);
    else if (input.kind === "text") await driver.typeText(conversationId, input.text);
    else if (input.kind === "key") await driver.pressKey(conversationId, input.key);
    else await driver.scroll(conversationId, input.dy);
  }
}
