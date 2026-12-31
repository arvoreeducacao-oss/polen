import { describe, expect, it } from "vitest";
import type { DriveResult } from "../areas/drive/client.ts";
import {
  DesktopReleaseCheck,
  type DesktopReleaseDrive,
  desktopReleaseFreshMs,
  desktopReleaseRetryMs,
  desktopReleaseRoutes,
} from "./desktop-release.ts";

const manifestUrl = "https://github.com/arvoreeducacao-oss/polen/releases/latest/download/release.json";
const release = { version: "0.3.0", files: [{ name: "polen-mac-arm64.dmg", size: 182_000_000 }] };

type Answer = Response | Error;

function fakeGitHub(answers: Answer[]) {
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    urls.push(String(input));
    const answer = answers.shift();
    if (!answer) throw new Error("no answer left");
    if (answer instanceof Error) throw answer;
    return answer;
  }) as typeof fetch;
  return { fetchImpl, urls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeCompanyDrive(answers: DriveResult<unknown>[], linked = { now: true }) {
  const paths: string[] = [];
  const drive: DesktopReleaseDrive = {
    connected: () => linked.now,
    request: async <T>(method: string, path: string) => {
      paths.push(`${method} ${path}`);
      const answer = answers.shift();
      if (!answer) throw new Error("no answer left");
      return answer as DriveResult<T>;
    },
  };
  return { drive, paths, linked };
}

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe("the latest desktop release", () => {
  it("reads the manifest of the latest public release and keeps it for six hours", async () => {
    const time = clock();
    const github = fakeGitHub([json(release), json({ ...release, version: "0.4.0" })]);
    const check = new DesktopReleaseCheck({ fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseFreshMs - 1);
    expect(await check.latest()).toEqual(release);
    expect(github.urls).toEqual([manifestUrl]);

    time.advance(1);
    expect((await check.latest())?.version).toBe("0.4.0");
    expect(github.urls).toHaveLength(2);
  });

  it("asks GitHub once when many pages ask at the same time", async () => {
    const github = fakeGitHub([json(release)]);
    const check = new DesktopReleaseCheck({ fetch: github.fetchImpl, now: clock().now });

    const answers = await Promise.all([check.latest(), check.latest(), check.latest()]);
    expect(answers).toEqual([release, release, release]);
    expect(github.urls).toHaveLength(1);
  });

  it("keeps the last good manifest when GitHub fails, and tries again after fifteen minutes", async () => {
    const time = clock();
    const github = fakeGitHub([json(release), new Error("offline"), json({ error: "busy" }, 503), json(release)]);
    const check = new DesktopReleaseCheck({ fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseFreshMs);
    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseRetryMs - 1);
    expect(await check.latest()).toEqual(release);
    expect(github.urls).toHaveLength(2);

    time.advance(1);
    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseRetryMs);
    expect(await check.latest()).toEqual(release);
    expect(github.urls).toHaveLength(4);
  });

  it("knows of no release when the latest one has no manifest, and does not ask again for six hours", async () => {
    const time = clock();
    const github = fakeGitHub([new Response("Not Found", { status: 404 })]);
    const check = new DesktopReleaseCheck({ fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toBeNull();
    time.advance(desktopReleaseFreshMs - 1);
    expect(await check.latest()).toBeNull();
    expect(github.urls).toHaveLength(1);
  });

  it("refuses a manifest that is not one, or that is too large", async () => {
    const time = clock();
    const github = fakeGitHub([
      json({ version: "latest", files: [] }),
      new Response("not json", { status: 200 }),
      new Response(JSON.stringify({ ...release, padding: "x".repeat(70 * 1024) }), { status: 200 }),
    ]);
    const check = new DesktopReleaseCheck({ fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toBeNull();
    time.advance(desktopReleaseRetryMs);
    expect(await check.latest()).toBeNull();
    time.advance(desktopReleaseRetryMs);
    expect(await check.latest()).toBeNull();
    expect(github.urls).toHaveLength(3);
  });

  it("answers the interface with the latest release, or none", async () => {
    const found = desktopReleaseRoutes(
      new DesktopReleaseCheck({ fetch: fakeGitHub([json(release)]).fetchImpl, now: clock().now }),
    );
    const response = await found.request("/");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ latest: release });

    const missing = desktopReleaseRoutes(
      new DesktopReleaseCheck({ fetch: fakeGitHub([new Error("offline")]).fetchImpl, now: clock().now }),
    );
    expect(await (await missing.request("/")).json()).toEqual({ latest: null });
  });

  it("reads the release the company keeps in its Drive, and never asks GitHub", async () => {
    const time = clock();
    const company = fakeCompanyDrive([
      { ok: true, data: { latest: release } },
      { ok: false, status: 503, error: "unreachable" },
      { ok: true, data: { latest: null } },
    ]);
    const github = fakeGitHub([]);
    const check = new DesktopReleaseCheck({ drive: company.drive, fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseFreshMs - 1);
    expect(await check.latest()).toEqual(release);
    expect(company.paths).toEqual(["GET /desktop-release"]);

    time.advance(1);
    expect(await check.latest()).toEqual(release);
    time.advance(desktopReleaseRetryMs);
    expect(await check.latest()).toBeNull();
    expect(company.paths).toHaveLength(3);
    expect(github.urls).toEqual([]);
  });

  it("asks the public release only while the desktop is linked to no company", async () => {
    const time = clock();
    const company = fakeCompanyDrive([{ ok: true, data: { latest: { ...release, version: "0.4.0" } } }], {
      now: false,
    });
    const github = fakeGitHub([json(release)]);
    const check = new DesktopReleaseCheck({ drive: company.drive, fetch: github.fetchImpl, now: time.now });

    expect(await check.latest()).toEqual(release);
    expect(github.urls).toEqual([manifestUrl]);

    company.linked.now = true;
    expect((await check.latest())?.version).toBe("0.4.0");
    expect(company.paths).toEqual(["GET /desktop-release"]);
  });
});
