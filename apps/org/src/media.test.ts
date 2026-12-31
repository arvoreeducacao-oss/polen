import { afterEach, describe, expect, it } from "vitest";
import { MediaClipState, MediaSound, MyCompany, ProxyToken, mediaPaths } from "@polen/shared";
import { isMediaPath, mediaCall } from "./media.ts";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const companyKey = "test-company-key";
const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

type Sent = { url: string; headers: Headers; body: unknown };

const audio = Buffer.from("a voice").toString("base64");
const speech = { model: "elevenlabs/eleven-v4", text: "Orders doubled this year.", voice: "voice0001" };

async function setup(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/models"))
      return Response.json({
        data: [{ id: "anthropic/claude-haiku-5.5", pricing: { input: "0.000001", output: "0.000005" } }],
      });
    const call = { url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as unknown };
    sent.push(call);
    return answer(call);
  }) as typeof fetch;
  const org = await openTestOrg({ people: ["caio", "davi"], fixedAdmins: ["davi"], upstream: { fetch: fetchImpl } });
  orgs.push(org);
  const me = async () => MyCompany.parse((await org.call("caio", "GET", "/me")).json);
  await me();
  const connection = String(
    (
      await org.call("davi", "POST", "/admin/connections", {
        provider: "vercel",
        key: companyKey,
        audience: { everyone: true },
      })
    ).json.id,
  );
  await org.call(
    "davi",
    "PUT",
    `/admin/models/${encodeURIComponent(`model:${connection}:anthropic/claude-haiku-5.5`)}`,
    {
      audience: { everyone: true },
    },
  );
  const issued = ProxyToken.parse(
    (
      await org.call("caio", "POST", "/engine/proxy-tokens", {
        engine: "chat",
        connectionId: connection,
        sessionId: "chat-1",
      })
    ).json,
  );
  const ask = (path: string, body: unknown) =>
    org.request(`/org/v1/connections/${connection}/openai${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${issued.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const costs = async () =>
    (
      await org.database.query<{ model: string; cost_micros: number; estimated: boolean }>(
        "SELECT model, cost_micros::int AS cost_micros, estimated FROM org_usage ORDER BY at, id",
      )
    ).rows;
  return { org, me, connection, ask, costs, sent };
}

describe("what the company key makes besides text", () => {
  it("speaks a text with the company key and charges each character", async () => {
    const { ask, costs, sent } = await setup(() => Response.json({ audio, warnings: [] }));
    const answer = await ask(mediaPaths.speech, speech);
    expect(answer.status).toBe(200);
    expect(MediaSound.parse(await answer.json())).toEqual({ audio });
    expect(sent[0]?.url).toBe("https://ai-gateway.vercel.sh/v4/ai/speech-model");
    expect(sent[0]?.headers.get("authorization")).toBe(`Bearer ${companyKey}`);
    expect(sent[0]?.headers.get("ai-model-id")).toBe(speech.model);
    expect(sent[0]?.body).toEqual({ text: speech.text, voice: speech.voice, outputFormat: "mp3" });
    expect(await costs()).toEqual([{ model: speech.model, cost_micros: speech.text.length * 80, estimated: false }]);
  });

  it("refuses what the limit does not cover, before it reaches the provider", async () => {
    const { org, ask, costs, sent } = await setup(() => Response.json({ audio }));
    await org.call("davi", "PUT", "/admin/limits", {
      subject: { kind: "default" },
      perPersonMicros: 1_000,
      totalMicros: null,
    });
    const answer = await ask(mediaPaths.speech, speech);
    expect(answer.status).toBe(403);
    expect(await answer.text()).toContain("limit_reached");
    expect(sent).toEqual([]);
    expect(await costs()).toEqual([]);
  });

  it("lets an admin close a model, and tells the person's computer which ones are open", async () => {
    const { org, me, connection, ask } = await setup(() => Response.json({ audio }));
    expect((await me()).media?.[0]?.models).toContain(speech.model);
    const rule = `/admin/models/${encodeURIComponent(`model:${connection}:${speech.model}`)}`;
    expect((await org.call("davi", "PUT", rule, { audience: { everyone: false, groupIds: [] } })).status).toBe(200);
    expect((await me()).media?.[0]?.models).not.toContain(speech.model);
    expect((await ask(mediaPaths.speech, speech)).status).toBe(403);
    expect((await org.call("davi", "PUT", rule, { audience: { everyone: true } })).status).toBe(200);
    expect((await ask(mediaPaths.speech, speech)).status).toBe(200);
    const chat = `/admin/models/${encodeURIComponent(`model:${connection}:anthropic/claude-haiku-5.5`)}`;
    await org.call("davi", "PUT", chat, { audience: { everyone: false, groupIds: [] } });
    const mine = await me();
    expect(mine.connections).toEqual([]);
    expect(mine.media?.[0]?.models).toContain(speech.model);
  });

  it("does not charge a request the provider refused, and says why", async () => {
    const { ask, costs } = await setup(() => new Response("this voice does not exist", { status: 404 }));
    const answer = await ask(mediaPaths.speech, speech);
    expect(answer.status).toBe(422);
    expect(await answer.text()).toContain("this voice does not exist");
    expect(await costs()).toEqual([]);
  });

  it("starts a clip, charges it once, and follows it until it is ready", async () => {
    const states = [
      { status: "pending" },
      { status: "completed", videos: [{ type: "url", url: "https://files.example/clip.mp4", mediaType: "video/mp4" }] },
    ];
    const { ask, costs, sent } = await setup(({ url }) =>
      Response.json(url.endsWith("/start") ? { operation: { id: "op-1" } } : states.shift()),
    );
    const model = "google/veo-3.1-lite-generate-001";
    const started = await ask(mediaPaths.clip, { model, prompt: "Waves at dawn", seconds: 8, shape: "landscape" });
    expect(await started.json()).toEqual({ operation: { id: "op-1" } });
    expect(sent[0]?.body).toMatchObject({ duration: 8, aspectRatio: "16:9", generateAudio: false });
    const follow = async () =>
      MediaClipState.parse(await (await ask(mediaPaths.clipStatus, { model, operation: { id: "op-1" } })).json());
    expect(await follow()).toEqual({ state: "working" });
    expect(await follow()).toEqual({
      state: "ready",
      clip: { from: "url", url: "https://files.example/clip.mp4" },
    });
    expect(await costs()).toEqual([{ model, cost_micros: 240_000, estimated: false }]);
  });
});

describe("reading a request", () => {
  it("takes only known models, each on its own path", () => {
    expect(isMediaPath("/v1/chat/completions")).toBe(false);
    expect(mediaCall("vercel", mediaPaths.speech, speech)?.micros).toBe(speech.text.length * 80);
    expect(mediaCall("openai", mediaPaths.speech, speech)).toBeNull();
    expect(mediaCall("vercel", mediaPaths.speech, { ...speech, model: "elevenlabs/music-v2.5" })).toBeNull();
    expect(mediaCall("vercel", mediaPaths.speech, { ...speech, providerOptions: {} })).toBeNull();
  });

  it("asks for a picture without a mark written over it", () => {
    const picture = { prompt: "An island of books", shape: "landscape" };
    const marked = (model: string) =>
      JSON.parse(mediaCall("vercel", mediaPaths.image, { ...picture, model })?.body ?? "{}").providerOptions;
    expect(marked("bytedance/seedream-5.5")).toEqual({ bytedance: { watermark: false } });
    expect(marked("bfl/flux-3.1-image")).toBeUndefined();
  });

  it("animates a picture only with a model that takes one", () => {
    const image = { mediaType: "image/jpeg", data: "AAAA" };
    const clip = { prompt: "It moves", seconds: 4, shape: "portrait", image };
    expect(mediaCall("vercel", mediaPaths.clip, { ...clip, model: "google/veo-3.1-lite-generate-001" })).toBeNull();
    const call = mediaCall("vercel", mediaPaths.clip, { ...clip, model: "google/veo-3.1-fast-generate-001" });
    expect(JSON.parse(call?.body ?? "{}")).toMatchObject({
      aspectRatio: "9:16",
      frameImages: [{ image: { type: "file", ...image }, frameType: "first_frame" }],
    });
  });
});
