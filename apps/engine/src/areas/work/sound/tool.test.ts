import { expect, it } from "vitest";
import { mediaPaths, type MyCompany, type ProxyToken } from "@polen/shared";
import { CompanyMedia } from "../../../company/media.ts";
import { mp3Seconds } from "../../../files/sound-length.ts";
import { createSoundTool } from "./tool.ts";
import { testMp3 } from "./test-mp3.ts";

const models = ["elevenlabs/eleven-v4", "elevenlabs/music-v2.5", "elevenlabs/sound-effects-v2"];

function setup(answer: (path: string, body: Record<string, unknown>) => Response, open = models) {
  const sent: { path: string; body: Record<string, unknown>; bearer: string | null }[] = [];
  const saved: { name: string; mime: string }[] = [];
  const costs: (number | null)[] = [];
  const revoked: string[] = [];
  const media = new CompanyMedia({
    client: {
      me: async () => ({ media: [{ connectionId: "connection-1", models: open }] }) as unknown as MyCompany,
      proxyToken: async () =>
        ({
          id: "token-1",
          token: "test-token",
          family: "openai",
          baseUrl: "https://polen.example.com/org/v1/connections/connection-1/openai/v1",
        }) as unknown as ProxyToken,
      revokeToken: async (id) => void revoked.push(id),
    },
    isIncognito: async () => false,
    fetch: (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname.replace("/org/v1/connections/connection-1/openai", "");
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push({ path, body, bearer: new Headers(init.headers).get("authorization") });
      return answer(path, body);
    }) as typeof fetch,
  });
  const tool = createSoundTool({
    media,
    files: {
      save: async ({ name, mime }) => {
        saved.push({ name, mime });
        return { id: `file_000000000000000${saved.length}` } as Awaited<
          ReturnType<Parameters<typeof createSoundTool>[0]["files"]["save"]>
        >;
      },
    },
    usage: { record: async ({ costMicros }) => void costs.push(costMicros) },
  });
  const run = (sounds: unknown) =>
    tool.run({ sounds }, { conversationId: "chat-1", signal: new AbortController().signal });
  return { run, sent, saved, costs, revoked };
}

const heard = (seconds: number) => Response.json({ audio: Buffer.from(testMp3(seconds)).toString("base64") });

it("reads how long an mp3 is, past the tag at its start", () => {
  const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 20, ...Array<number>(20).fill(255)]);
  expect(mp3Seconds(testMp3(2.4))).toBe(2.4);
  expect(mp3Seconds(new Uint8Array(Buffer.concat([tag, testMp3(2.4)])))).toBe(2.4);
  expect(mp3Seconds(new TextEncoder().encode("not a sound at all"))).toBeNull();
});

it("makes a voice and music, and gives the file and the length of each", async () => {
  const { run, sent, saved, costs, revoked } = setup((path) => heard(path === mediaPaths.music ? 12 : 2.4));
  const made = await run([
    { kind: "voice", text: "[pause] Orders doubled." },
    { kind: "voice", text: "In one year.", voice: "abcdefghijklmnopqrst" },
    { kind: "music", text: "soft piano", seconds: 12 },
  ]);
  expect(made.isError).toBe(false);
  expect(made.output).toContain("2.4 seconds");
  expect(made.output).toContain("12 seconds");
  expect(sent.map(({ path }) => path).sort()).toEqual([mediaPaths.music, mediaPaths.speech, mediaPaths.speech]);
  expect(sent[0]).toMatchObject({
    bearer: "Bearer test-token",
    body: { model: "elevenlabs/eleven-v4", text: "[pause] Orders doubled.", voice: "EXAVITQu4vr4xnSDxMaL" },
  });
  expect(sent[1]?.body.voice).toBe("abcdefghijklmnopqrst");
  expect(saved).toContainEqual({ name: "Orders doubled.mp3", mime: "audio/mpeg" });
  expect(costs).toContain(30_000);
  expect(revoked).toHaveLength(3);
});

it("says why a sound was not made and keeps the others", async () => {
  const { run } = setup((_path, body) =>
    body.text === "Two." ? Response.json({ error: { message: "The voice is unknown" } }, { status: 422 }) : heard(1.2),
  );
  const made = await run([
    { kind: "voice", text: "One." },
    { kind: "voice", text: "Two." },
    { kind: "music", text: "soft piano" },
    { kind: "voice", text: "Three.", voice: "nobody" },
  ]);
  expect(made.isError).toBe(false);
  expect(made.output).toContain('voice "Two.": not made. The voice is unknown');
  expect(made.output).toContain("For music, seconds goes from 3 to 180.");
  expect(made.output).toContain('There is no voice "nobody"');
});

it("is an error when nothing could be made", async () => {
  const { run } = setup(() => heard(1), ["elevenlabs/eleven-v4"]);
  const made = await run([{ kind: "music", text: "soft piano", seconds: 10 }]);
  expect(made).toMatchObject({ isError: true });
  expect(made.output).toContain("does not offer an AI for music");
});
