import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import { brand } from "@polen/shared/brand";
import type { CanopyLink } from "./daemon.ts";

export type CanopyTool = { name: string; description: string; inputSchema: Record<string, unknown> };
export type CanopyTab = { id: string; url: string; title: string };
export type CanopyCallResult = { text: string; isError: boolean };

export type CanopyApi = {
  tools: () => Promise<CanopyTool[]>;
  call: (
    session: string,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<CanopyCallResult>;
  tabs: (session: string) => Promise<CanopyTab[]>;
  evaluate: (tab: string, expression: string) => Promise<unknown>;
};

export class CanopyUnavailable extends Error {
  constructor() {
    super("canopy_unavailable");
    this.name = "CanopyUnavailable";
  }
}

const ListedTool = z.object({
  name: z.string(),
  description: z.string().default(""),
  inputSchema: z.record(z.string(), z.unknown()),
});
const Tab = z.object({ id: z.string(), url: z.string().default(""), title: z.string().default("") });
const Content = z.array(z.object({ type: z.string(), text: z.string().optional() }).loose());
const EvalAnswer = z.object({ result: z.unknown() });
const callTimeoutMs = 120_000;

export function textOf(content: unknown): string {
  const parsed = Content.safeParse(content);
  if (!parsed.success) return "";
  return parsed.data
    .map((item) => (item.type === "text" ? (item.text ?? "") : `[${item.type}]`))
    .filter(Boolean)
    .join("\n");
}

export class CanopyClient implements CanopyApi {
  private listed: { token: string; tools: Promise<CanopyTool[]> } | null = null;

  private readonly link: () => Promise<CanopyLink | null>;
  private readonly fetcher: typeof fetch;

  constructor(link: () => Promise<CanopyLink | null>, fetcher: typeof fetch = fetch) {
    this.link = link;
    this.fetcher = fetcher;
  }

  async tools(): Promise<CanopyTool[]> {
    const link = await this.requireLink();
    if (this.listed?.token !== link.token) {
      const tools = this.withClient(link, null, async (client) => {
        const page = await client.listTools();
        return page.tools.flatMap((tool) => {
          const parsed = ListedTool.safeParse(tool);
          return parsed.success ? [parsed.data] : [];
        });
      });
      this.listed = { token: link.token, tools };
      tools.catch(() => {
        if (this.listed?.tools === tools) this.listed = null;
      });
    }
    return this.listed.tools;
  }

  async call(
    session: string,
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<CanopyCallResult> {
    const link = await this.requireLink();
    return this.withClient(link, session, async (client) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: callTimeoutMs });
      return { text: textOf(result.content), isError: result.isError === true };
    });
  }

  async tabs(session: string): Promise<CanopyTab[]> {
    const link = await this.requireLink();
    const response = await this.fetcher(`${link.baseUrl}/tabs?session=${encodeURIComponent(session)}`, {
      headers: { authorization: `Bearer ${link.token}` },
    });
    if (!response.ok) throw new Error(`canopy_tabs_${response.status}`);
    const parsed = z.array(Tab).safeParse(await response.json());
    return parsed.success ? parsed.data : [];
  }

  async evaluate(tab: string, expression: string): Promise<unknown> {
    const link = await this.requireLink();
    const response = await this.fetcher(`${link.baseUrl}/tabs/${encodeURIComponent(tab)}/eval`, {
      method: "POST",
      headers: { authorization: `Bearer ${link.token}`, "content-type": "application/json" },
      body: JSON.stringify({ expression, silent: true }),
    });
    if (!response.ok) throw new Error(`canopy_eval_${response.status}`);
    const parsed = EvalAnswer.safeParse(await response.json());
    return parsed.success ? parsed.data.result : null;
  }

  private async requireLink(): Promise<CanopyLink> {
    const link = await this.link();
    if (!link) throw new CanopyUnavailable();
    return link;
  }

  private async withClient<T>(
    link: CanopyLink,
    session: string | null,
    use: (client: Client) => Promise<T>,
  ): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${link.token}` };
    if (session) headers["x-canopy-session"] = session;
    const client = new Client({ name: brand.slug, version: "1.0.0" }, { capabilities: {} });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${link.baseUrl}/mcp`), {
        requestInit: { headers },
        fetch: this.fetcher,
      }),
    );
    try {
      return await use(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}
