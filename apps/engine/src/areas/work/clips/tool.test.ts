import { expect, it } from "vitest";
import { maxEditableImageBytes, mediaPaths, type MyCompany, type ProxyToken } from "@polen/shared";
import { CompanyMedia } from "../../../company/media.ts";
import { guardedFetch } from "../../../net/outbound-fetch.ts";
import { createClipTool } from "./tool.ts";

type Deps = Parameters<typeof createClipTool>[0];
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(40)]);

function setup(options: { decision?: "allow_once" | "deny"; states?: unknown[]; fetch?: Deps["fetch"] } = {}) {
  const asked: { title: string; detail: string }[] = [];
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  const saved: { name: string; mime: string }[] = [];
  const costs: (number | null)[] = [];
  const states = [
    ...(options.states ?? [
      { state: "working" },
      { state: "ready", clip: { from: "url", url: "https://clips.example.com/a.mp4" } },
    ]),
  ];
  const media = new CompanyMedia({
    client: {
      me: async () =>
        ({
          media: [
            {
              connectionId: "connection-1",
              models: [
                "google/veo-3.1-lite-generate-001",
                "google/veo-3.1-fast-generate-001",
                "google/veo-3.1-generate-001",
              ],
            },
          ],
        }) as unknown as MyCompany,
      proxyToken: async () =>
        ({
          id: "token-1",
          token: "test-token",
          baseUrl: "https://polen.example.com/openai/v1",
        }) as unknown as ProxyToken,
      revokeToken: async () => undefined,
    },
    isIncognito: async () => false,
    fetch: (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace("/openai", "");
      sent.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return Response.json(path === mediaPaths.clip ? { operation: { id: "op-1" } } : states.shift());
    }) as typeof fetch,
  });
  const tool = createClipTool({
    media,
    approvals: {
      request: async ({ title, detail }: { title: string; detail: string }) => {
        asked.push({ title, detail });
        return options.decision ?? "allow_once";
      },
    } as unknown as Deps["approvals"],
    files: {
      save: async ({ name, mime }: { name: string; mime: string }) => {
        saved.push({ name, mime });
        return { id: "file_0123456789abcdef" };
      },
    } as unknown as Deps["files"],
    usage: { record: async ({ costMicros }) => void costs.push(costMicros) },
    fetch: options.fetch ?? (async () => new Response(new Uint8Array(mp4))),
    wait: async () => undefined,
  });
  const run = (input: Record<string, unknown> = {}) =>
    tool.run(
      { prompt: "A paper boat on a calm lake at dawn", seconds: 6, shape: "landscape", ...input },
      { conversationId: "chat-1", signal: new AbortController().signal },
    );
  return { run, asked, sent, saved, costs };
}

it("asks with the price, films, waits and gives the file for a scene", async () => {
  const { run, asked, sent, saved, costs } = setup();
  const made = await run();
  expect(asked[0]?.title).toBe("Film 6 seconds with Veo 3.1 Fast, about $0.60");
  expect(sent.map(({ path }) => path)).toEqual([mediaPaths.clip, mediaPaths.clipStatus, mediaPaths.clipStatus]);
  expect(sent[1]?.body).toEqual({ model: "google/veo-3.1-fast-generate-001", operation: { id: "op-1" } });
  expect(costs).toEqual([600_000]);
  expect(saved).toEqual([{ name: "A paper boat on a calm lake at dawn.mp4", mime: "video/mp4" }]);
  expect(made).toMatchObject({ isError: false });
  expect(made.output).toContain('<video src="moss-file:file_0123456789abcdef"');
});

it("spends nothing when the person says no", async () => {
  const { run, sent, costs } = setup({ decision: "deny" });
  expect((await run({ quality: "best" })).isError).toBe(true);
  expect(sent).toEqual([]);
  expect(costs).toEqual([]);
});

it("says why a clip could not be filmed", async () => {
  const { run, saved } = setup({ states: [{ state: "failed", reason: "The prompt was refused" }] });
  expect(await run()).toMatchObject({
    isError: true,
    output: "The video model could not film it: The prompt was refused",
  });
  expect(saved).toEqual([]);
});

it("never fetches a clip from inside the network", async () => {
  const { run, saved } = setup({
    states: [{ state: "ready", clip: { from: "url", url: "https://10.0.0.8/a.mp4" } }],
    fetch: guardedFetch(),
  });
  expect(await run()).toMatchObject({ isError: true });
  expect(saved).toEqual([]);
});

it("stops reading a clip that is too large", async () => {
  let read = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      read += 1;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
  });
  const { run, saved } = setup({ fetch: async () => new Response(endless) });
  expect((await run()).output).toContain("too large");
  expect(read * 1024 * 1024).toBeLessThan(maxEditableImageBytes + 4 * 1024 * 1024);
  expect(saved).toEqual([]);
});
