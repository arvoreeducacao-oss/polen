import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { computerChangePath, computerUpdatePath, computerVersionPath } from "@polen/shared";
import { createComputerVersionRoute } from "./computer-version.ts";

const origin = "https://polen.example.com";

function harness(options: {
  signedIn?: boolean;
  outdated?: boolean;
  changing?: boolean | "unreachable";
  updating?: boolean;
  withUpdates?: boolean;
}) {
  const asked: string[] = [];
  const replies: { status: number; body: unknown }[] = [];
  const route = createComputerVersionRoute({
    publicOrigin: origin,
    computers:
      options.withUpdates === false
        ? {}
        : {
            version: async (name) => {
              asked.push(`version:${name}`);
              return { outdated: options.outdated ?? false, inPlace: true };
            },
            changing: async (name) => {
              asked.push(`changing:${name}`);
              if (options.changing === "unreachable") throw new Error("no answer");
              return options.changing ?? false;
            },
            update: async (name) => {
              asked.push(`update:${name}`);
              return options.updating ?? false;
            },
          },
    sessionOf: async () => (options.signedIn === false ? null : { computer: "moss-ada" }),
    json: (_response, status, body) => {
      replies.push({ status, body });
    },
  });
  const call = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const request = { method, headers } as unknown as IncomingMessage;
    const handled = await route(request, {} as ServerResponse, new URL(path, origin));
    return { handled, reply: replies.at(-1), asked };
  };
  return call;
}

const fromApp = { origin, "x-polen": "1" };

describe("computer version", () => {
  it("tells the signed-in person whether their computer runs an older version", async () => {
    const call = harness({ outdated: true });
    expect(await call("GET", computerVersionPath)).toMatchObject({
      handled: true,
      reply: { status: 200, body: { outdated: true, inPlace: true } },
      asked: ["version:moss-ada"],
    });
  });

  it("tells the signed-in person whether a new version is taking over right now", async () => {
    expect(await harness({ changing: true })("GET", computerChangePath)).toMatchObject({
      reply: { status: 200, body: { changing: true } },
      asked: ["changing:moss-ada"],
    });
    expect((await harness({ changing: "unreachable" })("GET", computerChangePath)).reply).toEqual({
      status: 200,
      body: { changing: false },
    });
    expect((await harness({ signedIn: false })("GET", computerChangePath)).reply?.status).toBe(401);
  });

  it("updates only the person's own computer, only from the app", async () => {
    const call = harness({ updating: true });
    expect((await call("POST", computerUpdatePath)).reply).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(await call("POST", computerUpdatePath, fromApp)).toMatchObject({
      reply: { status: 200, body: { updating: true } },
      asked: ["update:moss-ada"],
    });
  });

  it("answers signed out without a session and stays out of other paths", async () => {
    const call = harness({ signedIn: false });
    expect((await call("GET", computerVersionPath)).reply).toEqual({ status: 401, body: { error: "signed_out" } });
    expect((await call("GET", "/gateway/sessions")).handled).toBe(false);
  });

  it("says up to date where computers do not update this way", async () => {
    const call = harness({ withUpdates: false });
    expect((await call("GET", computerVersionPath)).reply).toEqual({
      status: 200,
      body: { outdated: false, inPlace: false },
    });
    expect((await call("GET", computerChangePath)).reply).toEqual({ status: 200, body: { changing: false } });
    expect((await call("POST", computerUpdatePath, fromApp)).reply).toEqual({
      status: 200,
      body: { updating: false },
    });
  });
});
