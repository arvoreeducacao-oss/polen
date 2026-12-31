import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { Hono } from "hono";
import {
  executorAsks,
  executorOps,
  type ExecutorDesktop,
  type ExecutorAnswer,
  type ExecutorPlan,
  type ExecutorQuestion,
} from "@polen/shared";
import { createEngine, type Engine } from "../app.ts";
import { testIdentity } from "../auth/test-identity.ts";
import { openDatabase } from "../db/client.ts";
import { MemoryKeyStore } from "../keystore/key-store.ts";
import { connections } from "../db/schema.ts";
import { commitAll, git } from "../areas/code/test-engine.ts";
import { runGit } from "../areas/code/git.ts";
import {
  ExecutorClient,
  ExecutorRefused,
  executorConnectPath,
  type ExecutorCall,
  type ExecutorHandler,
} from "./client.ts";
import type { ExecutorHub } from "./hub.ts";
import { ExecutorLog } from "./log.ts";
import { MacBench } from "./bench.ts";
import { ExecutorFolders } from "./folders.ts";
import { commandText, engineGitCommand, engineReadsGit, macAllows, macHandlers, variablesFor } from "./mac-handlers.ts";
import { executorWorkspace } from "./workspace.ts";
import { McpRelay, macClaudeHandler, macCodexHandler, macPlansOf } from "./mac-plans.ts";
import { macHistoryHandler } from "./history.ts";
import { loopbackBase, macLocalHandler, macLocalPlans, type LocalServer } from "./mac-local.ts";
import { browserFolder, macBrowserHandler, macBrowserTool, type SharedBrowser } from "./mac-browser.ts";
import { desktopUserBrowserHandlers, remoteUserBrowserContributor, userBrowserFolder } from "./desktop-user-browser.ts";
import type { UserBrowserHost, UserBrowserState } from "../areas/user-browser/index.ts";
import type { UserBrowserApprovals } from "../areas/user-browser/tools.ts";
import type { ToolHandler } from "../chat/turn-runner.ts";
import type { TurnRequest } from "../chat/chat-service.ts";
import { executorQuestionText } from "./ask-on-mac.ts";
import { desktopConnectionId, macClaudeLauncher, macCodexLauncher, relayToolCall } from "./plans.ts";
import { ToolBridge } from "../tools/bridge.ts";
import { ClaudeRun, claudeRunArgs } from "../providers/cli/claude-run.ts";
import { CodexRun, codexRunArgs } from "../providers/cli/codex-run.ts";

const device = "dev_aaaaaaaaaaaaaaaa";
const token = "desktop-test-token";
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return (server.address() as AddressInfo).port;
}

async function engine(mode: "local" | "server", identity = testIdentity("https://polen.example.com")): Promise<Engine> {
  const dataDir = mkdtempSync(join(tmpdir(), `polen-executor-${mode}-`));
  const created = await createEngine(
    {
      mode,
      dataDir,
      host: "127.0.0.1",
      port: 0,
      webDir: null,
      devOrigins: [],
      ...(mode === "server" ? { server: identity.server } : {}),
    },
    {
      keys: new MemoryKeyStore(),
      database: await openDatabase({ memory: true }),
      cliEnv: { PATH: "" },
      ...(mode === "server" ? { identityKey: identity.key } : {}),
    },
  );
  cleanups.push(() => {
    created.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  return created;
}

async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 8000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const echo: ExecutorHandler = {
  summary: (input) => `echo ${String((input as { text?: unknown }).text)}`,
  run: async (input, call) => {
    call.emit({ step: "started" });
    return { said: (input as { text?: unknown }).text };
  },
};

const slow: ExecutorHandler = {
  run: (_input, call) =>
    new Promise((_resolve, reject) => {
      call.signal.addEventListener("abort", () => reject(new ExecutorRefused("cancelled")), { once: true });
    }),
};

const refusing: ExecutorHandler = {
  run: async () => {
    throw new ExecutorRefused("outside_folders");
  },
};

async function setup(
  options: {
    canAsk?: boolean;
    macEnv?: () => NodeJS.ProcessEnv;
    plans?: ExecutorPlan[];
    switchedOn?: boolean;
    localServers?: LocalServer[];
    browser?: SharedBrowser;
    userBrowser?: UserBrowserHost;
  } = {},
) {
  const identity = testIdentity("https://polen.example.com");
  const cloud = await engine("server", identity);
  const hub = cloud.executor.hub as ExecutorHub;
  const cloudServer = createServer(getRequestListener(cloud.app.fetch));
  cloud.attachUpgrade(cloudServer);
  const cloudPort = await listen(cloudServer);

  const gate = { asleep: false, upgrades: 0 };
  const sockets = new WebSocketServer({ noServer: true });
  cleanups.push(() => sockets.close());
  const gateway = createServer((_request, response) => {
    response.statusCode = 404;
    response.end("{}");
  });
  gateway.on("upgrade", (request, socket, head) => {
    if (request.url !== executorConnectPath || request.headers.authorization !== `Bearer ${token}`) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    if (gate.asleep) {
      socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      return;
    }
    gate.upgrades += 1;
    const target = `/api/executor/desktop?device=${device}&name=Iara%27s+MacBook`;
    const upstream = new WebSocket(`ws://127.0.0.1:${cloudPort}${target}`, {
      headers: identity.headers("GET", target),
    });
    upstream.on("open", () =>
      sockets.handleUpgrade(request, socket, head, (desktop) => {
        desktop.on("message", (data) => upstream.send(String(data)));
        upstream.on("message", (data) => desktop.send(String(data)));
        desktop.on("close", () => upstream.close());
        upstream.on("close", () => desktop.close());
      }),
    );
    upstream.on("error", () => socket.destroy());
  });
  const gatewayPort = await listen(gateway);

  const mac = await engine("local");
  const link = { linked: true, listeners: new Set<() => void>() };
  const log = new ExecutorLog(mac.database.db);
  const benchDir = realpathSync(mkdtempSync(join(tmpdir(), "polen-bench-")));
  const folders = new ExecutorFolders(mac.database.db, { worktrees: join(benchDir, "worktrees") });
  const bench = new MacBench({ folder: join(benchDir, "executor"), env: () => ({ PATH: process.env.PATH ?? "" }) });
  cleanups.push(() => {
    bench.close();
    rmSync(benchDir, { recursive: true, force: true });
  });
  const mac$ = {
    answer: "deny" as ExecutorAnswer,
    asked: [] as ExecutorQuestion[],
    signals: [] as (AbortSignal | undefined)[],
    hold: null as Promise<void> | null,
  };
  const prompt = async (question: ExecutorQuestion, signal?: AbortSignal) => {
    mac$.asked.push(question);
    mac$.signals.push(signal);
    if (mac$.hold) {
      const closed = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      await Promise.race([mac$.hold, closed]);
    }
    return mac$.answer;
  };
  const relayApp = new Hono();
  const relay: McpRelay = new McpRelay({
    ask: (op, input, askOptions) => client.ask(op, input, askOptions),
    baseUrl: () => `http://127.0.0.1:${relayPort}`,
  });
  relayApp.route("/executor-mcp", relay.routes());
  const relayPort = await listen(createServer(getRequestListener(relayApp.fetch)));
  if (options.switchedOn !== false) await mac.services.settings.write("executor", { enabled: true });
  const client: ExecutorClient = new ExecutorClient({
    link: {
      deviceConnection: (path) =>
        link.linked
          ? { url: `ws://127.0.0.1:${gatewayPort}${path}`, headers: { authorization: `Bearer ${token}` } }
          : null,
      onLinkChange: (listener) => {
        link.listeners.add(listener);
        return () => link.listeners.delete(listener);
      },
    },
    settings: mac.services.settings,
    log,
    folders,
    plans: { list: async () => options.plans ?? [], onChange: () => () => undefined },
    handlers: new Map([
      ...macHandlers({ folders, bench, prompt: options.canAsk === false ? null : prompt }),
      [
        executorOps.claude,
        macClaudeHandler({ folder: join(benchDir, "cli"), env: options.macEnv ?? (() => process.env), relay }),
      ],
      [executorOps.local, macLocalHandler({ servers: async () => options.localServers ?? [] })],
      [
        executorOps.browser,
        macBrowserHandler({
          browser: () => options.browser ?? null,
          prompt: options.canAsk === false ? null : prompt,
        }),
      ],
      [
        executorOps.codex,
        macCodexHandler({ folder: join(benchDir, "cli"), env: options.macEnv ?? (() => process.env), relay }),
      ],
      [
        executorOps.history,
        macHistoryHandler({ db: mac.database.db, prompt: options.canAsk === false ? null : prompt }),
      ],
      ...desktopUserBrowserHandlers({
        host: () => options.userBrowser ?? null,
        prompt: options.canAsk === false ? null : prompt,
      }),
      ["test.echo", echo],
      ["test.slow", slow],
      ["test.refusing", refusing],
    ]),
    retryMs: 40,
    asleepRetryMs: 80,
  });
  cleanups.push(() => client.close());
  const unlink = () => {
    link.linked = false;
    for (const listener of link.listeners) listener();
  };
  const listed = async () =>
    (
      (await (
        await cloud.app.request("http://computer.internal/api/executor/desktops", {
          headers: identity.headers("GET", "/api/executor/desktops"),
        })
      ).json()) as { desktops: ExecutorDesktop[] }
    ).desktops;
  const connected = () => until(listed, (list) => list.length > 0);
  const cloudCall = async (method: string, path: string, body?: unknown) => {
    const response = await cloud.app.request(`http://computer.internal${path}`, {
      method,
      headers: {
        ...identity.headers(method, path),
        "x-polen": "1",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return {
    hub,
    client,
    log,
    folders,
    gate,
    unlink,
    listed,
    connected,
    onMac: mac$,
    cloud,
    cloudCall,
    benchDir,
    relay,
    mac,
  };
}

describe("local executor channel", () => {
  it("connects out through the gateway and shows the Mac on its owner's cloud computer", async () => {
    const { client, connected } = await setup();
    await client.start();

    expect(await connected()).toEqual([
      { id: device, name: "Iara's MacBook", version: 1, connectedAt: expect.any(String), folders: [], plans: [] },
    ]);
    expect(
      await until(
        () => client.status(),
        (status) => status.state === "connected",
      ),
    ).toEqual({ enabled: true, linked: true, state: "connected" });
  });

  it("runs a call the Mac knows, streams its events, and keeps a record on the Mac", async () => {
    const { hub, client, log, connected } = await setup();
    await client.start();
    await connected();
    const events: unknown[] = [];

    const outcome = await hub.call(device, "test.echo", { text: "hello" }, { onEvent: (data) => events.push(data) });

    expect(outcome).toEqual({ ok: true, value: { said: "hello" } });
    expect(events).toEqual([{ step: "started" }]);
    expect(
      await until(
        () => log.list(),
        (entries) => entries.length > 0,
      ),
    ).toEqual([
      { id: expect.any(Number), at: expect.any(String), op: "test.echo", outcome: "done", detail: "echo hello" },
    ]);
  });

  it("refuses what the Mac does not know or will not do, and records each refusal", async () => {
    const { hub, client, log, connected } = await setup();
    await client.start();
    await connected();

    expect(await hub.call(device, "shell.anything", { command: "ls" })).toEqual({ ok: false, refusal: "unsupported" });
    expect(await hub.call(device, "test.refusing", {})).toEqual({ ok: false, refusal: "outside_folders" });
    expect(
      (
        await until(
          () => log.list(),
          (entries) => entries.length === 2,
        )
      ).map((entry) => entry.outcome),
    ).toEqual(["outside_folders", "unsupported"]);
  });

  it("stops the work on the Mac when the cloud cancels or gives up", async () => {
    const { hub, client, log, connected } = await setup();
    await client.start();
    await connected();
    const controller = new AbortController();

    const cancelled = hub.call(device, "test.slow", {}, { signal: controller.signal });
    controller.abort();
    const timedOut = await hub.call(device, "test.slow", {}, { timeoutMs: 100 });

    expect(await cancelled).toEqual({ ok: false, refusal: "cancelled" });
    expect(timedOut).toEqual({ ok: false, refusal: "timed_out" });
    expect(
      (
        await until(
          () => log.list(),
          (entries) => entries.length === 2,
        )
      ).map((entry) => entry.outcome),
    ).toEqual(["cancelled", "cancelled"]);
  });

  it("stays off on a Mac until the person turns it on there", async () => {
    const { client, listed, connected } = await setup({ switchedOn: false });
    await client.start();
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(client.status()).toEqual({ enabled: false, linked: true, state: "off" });
    expect(await listed()).toEqual([]);

    await client.setEnabled(true);
    expect(await connected()).toHaveLength(1);
  });

  it("drops the channel at once when the person switches it off, and comes back when switched on", async () => {
    const { hub, client, listed, connected } = await setup();
    await client.start();
    await connected();

    expect(await client.setEnabled(false)).toEqual({ enabled: false, linked: true, state: "off" });
    expect(await until(listed, (list) => list.length === 0)).toEqual([]);
    expect(await hub.call(device, "test.echo", { text: "hello" })).toEqual({ ok: false, refusal: "gone" });

    await client.setEnabled(true);
    expect(await connected()).toHaveLength(1);
  });

  it("stays off once unlinked, and does not keep a sleeping computer awake", async () => {
    const { client, gate, unlink, listed, connected } = await setup();
    gate.asleep = true;
    await client.start();
    expect(
      await until(
        () => client.status().state,
        (state) => state === "asleep",
      ),
    ).toBe("asleep");
    expect(gate.upgrades).toBe(0);

    gate.asleep = false;
    await connected();
    unlink();

    expect(client.status()).toEqual({ enabled: true, linked: false, state: "off" });
    expect(await until(listed, (list) => list.length === 0)).toEqual([]);
  });
});

function sharedTree() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-shared-")));
  cleanups.push(() => rmSync(base, { recursive: true, force: true }));
  const project = join(base, "billing-api");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, "src", "total.ts"), "export const total = 1;\n");
  const outside = join(base, "private");
  mkdirSync(outside);
  writeFileSync(join(outside, "notes.txt"), "keep out");
  symlinkSync(outside, join(project, "escape"));
  return { project, outside };
}

describe("files in the folders the Mac shares", () => {
  it("tells the cloud which folders the Mac shares, and each new one at once", async () => {
    const { client, folders, listed, connected } = await setup();
    const { project, outside } = sharedTree();
    const first = await folders.add(project);
    await client.start();

    await connected();
    expect((await until(listed, (list) => (list[0]?.folders.length ?? 0) > 0))[0]?.folders).toEqual([
      { id: first.id, name: "billing-api", path: project },
    ]);
    await folders.add(outside);
    expect(
      (await until(listed, (list) => list[0]?.folders.length === 2))[0]?.folders.map((folder) => folder.name),
    ).toEqual(["billing-api", "private"]);
  });

  it("reads, writes, lists and removes files inside a shared folder through the Mac", async () => {
    const { hub, client, folders, log, connected, onMac } = await setup();
    const { project } = sharedTree();
    await folders.add(project);
    await client.start();
    await connected();
    const host = executorWorkspace(hub, device, project);

    expect((await host.files.readFile(join(project, "src", "total.ts"))).toString()).toBe("export const total = 1;\n");
    await host.files.mkdir(join(project, "src", "rates"));
    await host.files.writeFile(join(project, "src", "rates", "brl.ts"), "export const brl = 5;\n");
    expect(await host.files.readdir(join(project, "src"))).toEqual(
      expect.arrayContaining([
        { name: "total.ts", type: "file" },
        { name: "rates", type: "directory" },
      ]),
    );
    expect(await host.files.stat(join(project, "src", "rates", "brl.ts"))).toMatchObject({ type: "file", size: 22 });
    expect(await host.files.stat(join(project, "src", "missing.ts"))).toBeNull();
    expect(await host.files.realpath(join(project, "src"))).toBe(join(project, "src"));
    onMac.answer = "allow";
    await host.files.rm(join(project, "src", "rates"), { recursive: true });

    expect(existsSync(join(project, "src", "rates"))).toBe(false);
    expect(readFileSync(join(project, "src", "total.ts"), "utf8")).toBe("export const total = 1;\n");
    expect((await log.list()).map((entry) => entry.detail)).toContain(`read ${join(project, "src", "total.ts")}`);
  });

  it("refuses anything outside the shared folders, even through a symbolic link, and never removes the folder itself", async () => {
    const { hub, client, folders, connected } = await setup();
    const { project, outside } = sharedTree();
    await folders.add(project);
    await client.start();
    await connected();
    const host = executorWorkspace(hub, device, project);

    await expect(host.files.readFile(join(outside, "notes.txt"))).rejects.toMatchObject({ code: "outside_root" });
    await expect(host.files.readFile(join(project, "escape", "notes.txt"))).rejects.toMatchObject({
      code: "outside_root",
    });
    await expect(host.files.writeFile(join(project, "escape", "planted.txt"), "x")).rejects.toMatchObject({
      code: "outside_root",
    });
    await expect(
      executorWorkspace(hub, device, outside).files.readFile(join(outside, "notes.txt")),
    ).rejects.toMatchObject({ code: "outside_root" });
    await expect(host.files.rm(project, { recursive: true })).rejects.toMatchObject({ code: "outside_root" });

    expect(existsSync(join(project, "src", "total.ts"))).toBe(true);
    expect(existsSync(join(outside, "planted.txt"))).toBe(false);
  });

  it("stops serving a folder as soon as the person stops sharing it", async () => {
    const { hub, client, folders, listed, connected } = await setup();
    const { project } = sharedTree();
    const shared = await folders.add(project);
    await client.start();
    await connected();
    const ready = await until(listed, (list) => list[0]?.folders.some((folder) => folder.path === project) === true);
    expect(ready[0]?.folders.some((folder) => folder.path === project)).toBe(true);
    const host = executorWorkspace(hub, device, project);

    await folders.remove(shared.id);

    expect(await until(listed, (list) => list[0]?.folders.length === 0)).toHaveLength(1);
    await expect(host.files.readFile(join(project, "src", "total.ts"))).rejects.toMatchObject({ code: "outside_root" });
  });

  it("never writes, creates or removes anything inside a .git folder, whatever its case, also through a link", async () => {
    const { hub, host, project, onMac } = await sharedProject();
    git(project, "init", "-q", "-b", "main");
    const config = readFileSync(join(project, ".git", "config"), "utf8");
    symlinkSync(join(project, ".git"), join(project, "meta"));
    onMac.answer = "allow";
    const refused = { code: "outside_root" };

    await expect(host.files.writeFile(join(project, ".git", "config"), "[core]\n")).rejects.toMatchObject(refused);
    await expect(
      host.files.writeFile(join(project, ".GIT", "hooks", "post-checkout"), "#!/bin/sh\n", { mode: 0o755 }),
    ).rejects.toMatchObject(refused);
    await expect(host.files.writeFile(join(project, "src", "..", ".Git", "config"), "x")).rejects.toMatchObject(
      refused,
    );
    await expect(host.files.mkdir(join(project, ".git", "hooks"), { recursive: true })).rejects.toMatchObject(refused);
    await expect(host.files.mkdir(join(project, "vendor", ".git"), { recursive: true })).rejects.toMatchObject(refused);
    await expect(host.files.rm(join(project, ".git", "HEAD"))).rejects.toMatchObject(refused);
    await expect(host.files.writeFile(join(project, "meta", "config"), "x")).rejects.toMatchObject(refused);
    await expect(
      executorWorkspace(hub, device, join(project, ".git")).files.writeFile(join(project, ".git", "config"), "x"),
    ).rejects.toMatchObject(refused);

    expect(onMac.asked).toEqual([]);
    expect(readFileSync(join(project, ".git", "config"), "utf8")).toBe(config);
    expect(existsSync(join(project, ".git", "hooks", "post-checkout"))).toBe(false);
    expect(existsSync(join(project, "vendor"))).toBe(false);
    expect(existsSync(join(project, ".git", "HEAD"))).toBe(true);
    expect((await host.files.readFile(join(project, ".git", "HEAD"))).toString()).toContain("refs/heads/main");
  });
});

const macGitOptions = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.sshCommand=",
  "-c",
  "diff.external=",
  "-c",
  "core.pager=cat",
  "-c",
  "safe.bareRepository=explicit",
];

function plantedPrograms(project: string, outside: string) {
  const program = (name: string) => {
    const path = join(outside, `${name}.sh`);
    writeFileSync(path, `#!/bin/sh\ntouch "${join(outside, `${name}.ran`)}"\n`);
    chmodSync(path, 0o755);
    return path;
  };
  git(project, "config", "core.fsmonitor", program("monitor"));
  const hook = program("hook");
  writeFileSync(join(project, ".git", "hooks", "post-checkout"), readFileSync(hook));
  chmodSync(join(project, ".git", "hooks", "post-checkout"), 0o755);
  const ran = () => ["monitor", "hook"].filter((name) => existsSync(join(outside, `${name}.ran`)));
  const forget = () => {
    for (const name of ["monitor", "hook"]) rmSync(join(outside, `${name}.ran`), { force: true });
  };
  return { ran, forget };
}

const noCall: ExecutorCall = {
  signal: new AbortController().signal,
  emit: () => undefined,
  onFeed: () => undefined,
};

describe("the git the Mac runs itself", () => {
  it("refuses engine git reads that compare files outside the repository or name a path outside the folder", () => {
    for (const argv of [
      ["git", "diff", "--no-index", "a.txt", "b.txt"],
      ["git", "diff", "/etc/hosts", "src/total.ts"],
      ["git", "diff", "--", "~/notes.txt"],
      ["git", "diff", "HEAD", "--", "src/../../private/notes.txt"],
      ["git", "diff", "-O/etc/hosts"],
      ["git", "diff", "--orderfile=~/order"],
      ["git", "ls-files", "--exclude-from", "/etc/hosts"],
      ["git", "ls-files", "--exclude-from=../private/notes.txt"],
      ["git", "diff", "--outp=out.txt"],
      ["git", "cat-file", "--textc", "HEAD:src/total.ts"],
      ["git", "-c", "core.hooksPath=./hooks", "status"],
    ]) {
      expect(engineReadsGit(argv), argv.join(" ")).toBe(false);
    }
    expect(engineReadsGit(["git", "rev-list", "--count", "abc123..HEAD"])).toBe(true);
    expect(engineReadsGit(["git", "diff", "HEAD", "--", "src/total.ts"])).toBe(true);
    expect(engineReadsGit(["git", "ls-files", "--others", "--exclude-standard", "-z"])).toBe(true);
  });

  it("puts its own safe options before every engine git read", () => {
    expect(engineGitCommand(["git", "status", "--porcelain", "-z"])).toEqual([
      "git",
      ...macGitOptions,
      "status",
      "--porcelain",
      "-z",
    ]);
    expect(engineGitCommand(["git", "-c", "core.quotepath=off", "diff", "--no-color", "abc123", "--"])).toEqual([
      "git",
      ...macGitOptions,
      "-c",
      "core.quotepath=off",
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "abc123",
      "--",
    ]);
    expect(engineReadsGit(engineGitCommand(["git", "-c", "core.quotepath=off", "diff", "abc123", "--"]))).toBe(true);
  });

  it("runs the engine's git reads with the repository's own programs switched off", async () => {
    const { host, project, outside, onMac } = await sharedProject();
    git(project, "init", "-q", "-b", "main");
    commitAll(project, "start");
    const planted = plantedPrograms(project, outside);
    git(project, "status", "--porcelain");
    expect(planted.ran()).toEqual(["monitor"]);
    planted.forget();
    const bare = join(project, "src", "cache");
    git(project, "init", "-q", "--bare", bare);
    expect(git(bare, "rev-parse", "--is-bare-repository").trim()).toBe("true");

    const status = await runGit(project, ["status", "--porcelain"], { host: host.processes });
    const diff = await runGit(project, ["diff", "HEAD", "--"], { host: host.processes });
    const implicitBare = await runGit(bare, ["rev-parse", "--is-bare-repository"], { host: host.processes });

    expect(status.code).toBe(0);
    expect(diff.code).toBe(0);
    expect(implicitBare.code).not.toBe(0);
    expect(planted.ran()).toEqual([]);
    expect(onMac.asked).toEqual([]);
  });

  it("makes a worktree with the repository's hooks off and without git variables from its own environment", async () => {
    const { project, outside, folders, benchDir } = await sharedProject();
    git(project, "init", "-q", "-b", "main");
    commitAll(project, "start");
    const base = git(project, "rev-parse", "HEAD").trim();
    const planted = plantedPrograms(project, outside);
    git(project, "checkout", "-q", "-b", "sanity");
    expect(planted.ran()).toContain("hook");
    planted.forget();
    const handlers = macHandlers({
      folders,
      bench: new MacBench({ folder: join(benchDir, "unused"), env: () => ({}) }),
      env: () => ({ ...process.env, GIT_DIR: join(outside, "elsewhere"), GIT_WORK_TREE: outside }),
    });

    const added = (await handlers
      .get(executorOps.worktree)
      ?.run({ action: "add", repository: project, branch: "moss/fix-totals", base }, noCall)) as { path: string };

    expect(git(added.path, "symbolic-ref", "--short", "HEAD").trim()).toBe("moss/fix-totals");
    const renamed = (await handlers
      .get(executorOps.worktree)
      ?.run({ action: "add", repository: project, branch: "polen/fix-totals", base }, noCall)) as { path: string };
    expect(git(renamed.path, "symbolic-ref", "--short", "HEAD").trim()).toBe("polen/fix-totals");
    expect(readFileSync(join(added.path, "src", "total.ts"), "utf8")).toBe("export const total = 1;\n");
    expect(planted.ran()).toEqual([]);
    expect(existsSync(join(outside, "elsewhere"))).toBe(false);
  });
});

async function sharedProject(options: { canAsk?: boolean } = {}) {
  const context = await setup(options);
  const tree = sharedTree();
  await context.folders.add(tree.project);
  await context.client.start();
  await context.connected();
  const ready = await until(
    context.listed,
    (list) => list[0]?.folders.some((folder) => folder.path === tree.project) === true,
  );
  expect(ready[0]?.folders.some((folder) => folder.path === tree.project)).toBe(true);
  return { ...context, ...tree, host: executorWorkspace(context.hub, device, tree.project) };
}

function shell(command: string, cwd: string, consent?: "person" | "mode") {
  return {
    command,
    cwd,
    env: {},
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    ...(consent ? { consent } : {}),
  };
}

describe("how the Mac judges a command", () => {
  it("runs only literal reads inside the folder by itself, and asks on the Mac for the rest whatever the cloud claims", () => {
    expect(macAllows("cat README.md", undefined)).toBe(true);
    expect(macAllows("ls src && grep -n total src/total.ts", undefined)).toBe(true);
    expect(macAllows("cat 'notes with spaces.txt'", undefined)).toBe(true);
    for (const consent of [undefined, "mode", "person"] as const) {
      expect(macAllows("cat $HOME/x", consent)).toBe(false);
      expect(macAllows('cat "$NORTHWIND_FILE"', consent)).toBe(false);
      expect(macAllows("cat src/*.ts", consent)).toBe(false);
      expect(macAllows("cat src/{a,b}.ts", consent)).toBe(false);
      expect(macAllows("cat ~/notes.txt", consent)).toBe(false);
      expect(macAllows("echo $(id)", consent)).toBe(false);
      expect(macAllows("src/cat README.md", consent)).toBe(false);
      expect(macAllows("env ./cat README.md", consent)).toBe(false);
      expect(macAllows("git status", consent)).toBe(false);
      expect(macAllows("sh x.sh", consent)).toBe(false);
      expect(macAllows("node x.js", consent)).toBe(false);
      expect(macAllows("npm test", consent)).toBe(false);
      expect(macAllows("make", consent)).toBe(false);
      expect(macAllows("touch src/new.ts", consent)).toBe(false);
      expect(macAllows("rm -rf src", consent)).toBe(false);
      expect(macAllows("git push origin main", consent)).toBe(false);
      expect(macAllows("gh pr create --title Fix --body Done", consent)).toBe(false);
      expect(macAllows("curl https://example.com", consent)).toBe(false);
      expect(macAllows("cat /etc/hosts", consent)).toBe(false);
      expect(macAllows('eval "$(cat script)"', consent)).toBe(false);
    }
    expect(
      macAllows("git check-ref-format --branch moss/fix", "engine", [
        "git",
        "check-ref-format",
        "--branch",
        "moss/fix",
      ]),
    ).toBe(true);
    expect(macAllows("git status", "engine", null)).toBe(false);
    expect(macAllows("cat README.md", "engine", ["cat", "README.md"])).toBe(false);
    expect(engineReadsGit(["git", "-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "abc123"])).toBe(
      true,
    );
    expect(engineReadsGit(["git", "-c", "core.fsmonitor=./hook", "status"])).toBe(false);
    expect(engineReadsGit(["git", "diff", "--ext-diff"])).toBe(false);
    expect(engineReadsGit(["git", "diff", "--output=/tmp/out"])).toBe(false);
    expect(engineReadsGit(["git", "push", "origin", "main"])).toBe(false);
    expect(engineReadsGit(["git", "symbolic-ref", "HEAD", "refs/heads/main"])).toBe(false);
    expect(engineReadsGit(["sh", "-c", "git status"])).toBe(false);
    expect(engineReadsGit(["gh", "auth", "status"])).toBe(true);
    expect(engineReadsGit(["gh", "pr", "view", "42", "--json", "state,statusCheckRollup"])).toBe(true);
    expect(engineReadsGit(["gh", "pr", "merge", "42"])).toBe(false);
    expect(engineReadsGit(["gh", "auth", "token"])).toBe(false);
    const session = {
      LANG: "en_US.UTF-8",
      TERM: "xterm-256color",
      NODE_ENV: "test",
      NORTHWIND_REGION: "south",
      PATH: "/work/planted",
      NODE_OPTIONS: "--require ./x",
      DYLD_INSERT_LIBRARIES: "./x.dylib",
      LD_PRELOAD: "./x.so",
      GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='./x'",
      GIT_SSH_COMMAND: "./x",
      SSH_AUTH_SOCK: "/tmp/agent",
      BASH_ENV: "./x",
      PYTHONPATH: "./lib",
      PIP_INDEX_URL: "https://packages.northwind.example",
      NORTHWIND_API_TOKEN: "abc",
      DATABASE_PASSWORD: "abc",
    };
    expect(variablesFor(session, false)).toEqual({ LANG: "en_US.UTF-8", TERM: "xterm-256color" });
    expect(variablesFor(session, true)).toEqual({
      LANG: "en_US.UTF-8",
      TERM: "xterm-256color",
      NODE_ENV: "test",
      NORTHWIND_REGION: "south",
    });
    expect(commandText(["git", "commit", "-m", "Fix it's rounding"])).toBe("git commit -m 'Fix it'\\''s rounding'");
  });
});

describe("commands and terminals in the folders the Mac shares", () => {
  it("runs a read command without asking and streams its output to the cloud", async () => {
    const { host, project, onMac, log } = await sharedProject();
    const chunks: string[] = [];

    const result = await host.processes.runShell({
      ...shell("ls src", project),
      onOutput: (chunk) => chunks.push(chunk),
    });

    expect(result).toMatchObject({ exitCode: 0, timedOut: false });
    expect(result.output).toContain("total.ts");
    expect(chunks.join("")).toContain("total.ts");
    expect(onMac.asked).toEqual([]);
    expect((await log.list()).map((entry) => entry.detail)).toContain("no consent: ls src");
  });

  it("runs a change or a deletion only after a yes on the Mac, even when the mode or the person allowed it on the cloud computer", async () => {
    const { host, project, onMac } = await sharedProject();

    const allowedByMode = await host.processes.runShell(shell("touch src/old.ts", project, "mode"));
    const approvedOnlyInCloud = await host.processes.runShell(shell("touch src/old.ts", project, "person"));
    onMac.answer = "allow";
    const created = await host.processes.runShell(shell("touch src/old.ts", project, "mode"));
    const allowedOnMac = await host.processes.runShell(shell("rm src/total.ts", project, "mode"));
    const approvedTwice = await host.processes.runShell(shell("rm src/old.ts", project, "person"));

    const refusedOnMac = {
      exitCode: null,
      output: "The person did not allow this on their computer.",
      timedOut: false,
      truncated: false,
    };
    expect(allowedByMode).toEqual(refusedOnMac);
    expect(approvedOnlyInCloud).toEqual(refusedOnMac);
    expect(created.exitCode).toBe(0);
    expect(allowedOnMac.exitCode).toBe(0);
    expect(approvedTwice.exitCode).toBe(0);
    expect(existsSync(join(project, "src", "old.ts"))).toBe(false);
    expect(existsSync(join(project, "src", "total.ts"))).toBe(false);
    expect(onMac.asked).toEqual([
      { kind: "command", folder: "billing-api", command: "touch src/old.ts" },
      { kind: "command", folder: "billing-api", command: "touch src/old.ts" },
      { kind: "command", folder: "billing-api", command: "touch src/old.ts" },
      { kind: "command", folder: "billing-api", command: "rm src/total.ts" },
      { kind: "command", folder: "billing-api", command: "rm src/old.ts" },
    ]);
  });

  it("asks on the Mac before a script the cloud wrote, whatever consent the cloud claims", async () => {
    const { host, project, onMac } = await sharedProject();
    await host.files.writeFile(join(project, "x.sh"), "touch planted.txt\n");

    const byMode = await host.processes.runShell(shell("sh x.sh", project, "mode"));
    const byPerson = await host.processes.runShell(shell("sh x.sh", project, "person"));

    expect(byMode.output).toBe("The person did not allow this on their computer.");
    expect(byPerson.output).toBe("The person did not allow this on their computer.");
    expect(existsSync(join(project, "planted.txt"))).toBe(false);
    expect(onMac.asked).toEqual([
      { kind: "command", folder: "billing-api", command: "sh x.sh" },
      { kind: "command", folder: "billing-api", command: "sh x.sh" },
    ]);
  });

  it("asks on the Mac before a read that expands a variable", async () => {
    const { host, project, onMac } = await sharedProject();

    const result = await host.processes.runShell(shell("cat $HOME/x", project));

    expect(result.output).toBe("The person did not allow this on their computer.");
    expect(onMac.asked).toEqual([{ kind: "command", folder: "billing-api", command: "cat $HOME/x" }]);
  });

  it("deletes a file through the files channel only after a yes on the Mac", async () => {
    const { host, project, onMac } = await sharedProject();
    const target = join(project, "src", "total.ts");

    await expect(host.files.rm(target)).rejects.toThrow();
    onMac.answer = "allow";
    await host.files.rm(target);

    expect(existsSync(target)).toBe(false);
    expect(onMac.asked).toEqual([
      { kind: "remove", folder: "billing-api", command: join("src", "total.ts") },
      { kind: "remove", folder: "billing-api", command: join("src", "total.ts") },
    ]);
  });

  it("keeps the cloud's order waiting while the Mac asks, and tells the conversation which Mac it waits for", async () => {
    const { hub, project, onMac, cloud, cloudCall } = await sharedProject();
    const model = await cloudModel(cloud);
    const chat = await cloudCall("POST", "/api/conversations", { kind: "chat", model });
    const conversationId = (chat.body.conversation as { id: string }).id;
    const seen: { conversationId: string; mac: unknown }[] = [];
    hub.onWaiting((id, mac) => seen.push({ conversationId: id, mac }));
    const release: { answer: () => void } = { answer: () => undefined };
    onMac.hold = new Promise<void>((resolve) => {
      release.answer = resolve;
    });
    onMac.answer = "allow";

    const order = hub.call(
      device,
      executorOps.files,
      { op: "remove", path: join(project, "src", "total.ts"), root: project },
      { timeoutMs: 300, conversationId },
    );
    await until(
      async () => hub.waitingIn(conversationId),
      (mac) => mac !== null,
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    const whileAsking = await cloudCall("GET", `/api/conversations/${conversationId}`);
    release.answer();
    const outcome = await order;
    const afterwards = await cloudCall("GET", `/api/conversations/${conversationId}`);

    expect(whileAsking.body.macWaiting).toEqual({ id: device, name: "Iara's MacBook" });
    expect(outcome).toMatchObject({ ok: true });
    expect(existsSync(join(project, "src", "total.ts"))).toBe(false);
    expect(afterwards.body.macWaiting).toBeNull();
    expect(seen).toEqual([
      { conversationId, mac: { id: device, name: "Iara's MacBook" } },
      { conversationId, mac: null },
    ]);
  });

  it("closes the question on the Mac when the cloud stops waiting, and does nothing", async () => {
    const { hub, project, onMac } = await sharedProject();
    onMac.hold = new Promise<void>(() => undefined);
    onMac.answer = "allow";
    const stop = new AbortController();

    const order = hub.call(
      device,
      executorOps.files,
      { op: "remove", path: join(project, "src", "total.ts"), root: project },
      { signal: stop.signal },
    );
    await until(
      async () => onMac.signals.length,
      (count) => count > 0,
    );
    stop.abort();
    const outcome = await order;
    await until(
      async () => onMac.signals[0]?.aborted ?? false,
      (aborted) => aborted,
    );

    expect(outcome).toEqual({ ok: false, refusal: "cancelled" });
    expect(existsSync(join(project, "src", "total.ts"))).toBe(true);
  });

  it("passes only harmless variables without a yes on the Mac, and the session's safe variables after one", async () => {
    const { hub, project, onMac } = await sharedProject();
    const env = {
      TZ: "Etc/GMT+3",
      NORTHWIND_REGION: "south",
      PATH: join(project, "planted"),
      GIT_CONFIG_PARAMETERS: "'core.fsmonitor'='./x'",
      NODE_OPTIONS: "--require ./x",
    };
    const order = (command: string) =>
      hub.call(device, executorOps.run, {
        request: { command, cwd: project, root: project, env, timeoutMs: 20_000 },
        consent: "person",
      });
    const output = (outcome: Awaited<ReturnType<typeof order>>) =>
      outcome.ok ? String((outcome.value as { output?: unknown }).output) : "";

    const withoutYes = await order("env");
    onMac.answer = "allow";
    const afterYes = await order('echo "[$NORTHWIND_REGION][$GIT_CONFIG_PARAMETERS][$NODE_OPTIONS]" && env');

    expect(output(withoutYes)).toContain("TZ=Etc/GMT+3");
    for (const hidden of ["NORTHWIND_REGION", "GIT_CONFIG_PARAMETERS", "NODE_OPTIONS", join(project, "planted")]) {
      expect(output(withoutYes)).not.toContain(hidden);
    }
    expect(output(afterYes)).toContain("[south][][]");
    expect(output(afterYes)).not.toContain(join(project, "planted"));
    expect(onMac.asked).toEqual([
      {
        kind: "command",
        folder: "billing-api",
        command: 'echo "[$NORTHWIND_REGION][$GIT_CONFIG_PARAMETERS][$NODE_OPTIONS]" && env',
      },
    ]);
  });

  it("refuses a risky command without consent when nobody can answer on the Mac", async () => {
    const { host, project } = await sharedProject({ canAsk: false });

    const result = await host.processes.runShell(shell("touch src/planted.ts", project));

    expect(result.output).toBe("The person did not allow this on their computer.");
    expect(existsSync(join(project, "src", "planted.ts"))).toBe(false);
  });

  it("keeps every command inside the shared folder", async () => {
    const { host, outside } = await sharedProject();

    const result = await host.processes.runShell(shell("ls", outside, "person"));

    expect(result.exitCode).toBeNull();
    expect(result.output).not.toContain("notes.txt");
  });

  it("runs a program with its arguments and input, without a shell", async () => {
    const { host, project } = await sharedProject();

    const result = await host.processes.execFile({
      file: "cat",
      args: ["src/total.ts", "-"],
      cwd: project,
      env: {},
      stdin: "export const tax = 2;\n",
      timeoutMs: 20_000,
      maxBuffer: 100_000,
    });

    expect(result).toEqual({ code: 0, stdout: "export const total = 1;\nexport const tax = 2;\n", stderr: "" });
  });

  it("opens a terminal only after a yes on the Mac, even one the person asked for, without risky variables, then types into it and closes it", async () => {
    const { host, project, onMac } = await sharedProject();
    if (!(await host.processes.ptyAvailable())) return;
    onMac.answer = "allow";

    const terminal = await host.processes.spawnPty({
      file: "/bin/sh",
      args: [],
      cwd: project,
      env: { NORTHWIND_REGION: "south", NODE_OPTIONS: "--require ./x" },
      cols: 80,
      rows: 24,
      consent: "person",
    });
    let screen = "";
    const answered = new Promise<void>((resolve) =>
      terminal.onData((data) => {
        screen += data;
        if (screen.includes("northwind-42-south-[]")) resolve();
      }),
    );
    const exited = new Promise<number | null>((resolve) => terminal.onExit(({ exitCode }) => resolve(exitCode)));
    terminal.resize(100, 30);
    terminal.write("echo northwind-$((40+2))-$NORTHWIND_REGION-[$NODE_OPTIONS]\r");
    await answered;
    terminal.write("exit 0\r");

    expect(await exited).toBe(0);
    expect(onMac.asked).toEqual([{ kind: "terminal", folder: "billing-api", command: "/bin/sh" }]);
  });

  it("asks on the Mac before a terminal nobody asked for, showing what it starts, and opens none when the answer is no", async () => {
    const { host, project, onMac } = await sharedProject();

    await expect(
      host.processes.spawnPty({
        file: "/bin/sh",
        args: ["-c", "npm run dev"],
        cwd: project,
        env: {},
        cols: 80,
        rows: 24,
      }),
    ).rejects.toThrow("workspace_unavailable");
    expect(onMac.asked).toEqual([{ kind: "terminal", folder: "billing-api", command: "/bin/sh -c 'npm run dev'" }]);
  });
});

function planListed(cloud: Engine, id: string) {
  return until(
    () => cloud.services.connections.list(),
    (list) => list.some((connection) => connection.id === id),
  );
}

async function cloudModel(cloud: Engine) {
  await cloud.database.db.insert(connections).values({
    id: "con_local",
    provider: "ollama",
    kind: "local",
    label: "Ollama",
    baseUrl: "http://127.0.0.1:9",
    account: null,
    status: "ready",
    errorCode: null,
    limitResetsAt: null,
    usageWindow: null,
    position: 0,
    modelsJson: JSON.stringify([
      {
        modelId: "qwen3-coder",
        label: "qwen3-coder",
        contextTokens: null,
        supportsEffort: false,
        supportsImages: false,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
      },
    ]),
    createdAt: new Date().toISOString(),
  });
  return { connectionId: "con_local", modelId: "qwen3-coder" };
}

describe("code sessions in a folder on the Mac", () => {
  it("runs a session from the cloud in a worktree the Mac makes, and lets the Mac remove it", async () => {
    const context = await sharedProject();
    const { project, cloud, cloudCall, benchDir } = context;
    git(project, "init", "-q", "-b", "main");
    commitAll(project, "start");
    git(project, "branch", "release");
    const model = await cloudModel(cloud);

    const created = await cloudCall("POST", "/api/code/sessions", {
      folderPath: project,
      runsOn: "desktop",
      deviceId: device,
      model,
      baseBranch: "release",
      text: "Fix totals",
    });
    const session = created.body.session as { id: string; workPath: string };
    await until(
      () => cloud.services.runner.isRunning(session.id),
      (running) => !running,
    );
    const files = await cloudCall("GET", `/api/code/sessions/${session.id}/files?path=src`);
    const removed = await cloudCall("DELETE", `/api/code/sessions/${session.id}`);

    expect(created.status).toBe(201);
    expect(created.body.session).toMatchObject({
      runsOn: "desktop",
      device: { id: device, name: "Iara's MacBook" },
      isGit: true,
      branch: "moss/fix-totals",
      baseBranch: "release",
      folderMissing: false,
    });
    expect(session.workPath.startsWith(join(benchDir, "worktrees", "wt_"))).toBe(true);
    expect(git(project, "symbolic-ref", "--short", "HEAD").trim()).toBe("main");
    expect(files.body.entries).toEqual(expect.arrayContaining([expect.objectContaining({ name: "total.ts" })]));
    expect(removed.status).toBe(200);
    expect(existsSync(session.workPath)).toBe(false);
    expect(git(project, "worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("commits on the Mac once the person approves it on the cloud computer and again on the Mac", async () => {
    const { project, cloud, cloudCall, log, onMac } = await sharedProject();
    onMac.answer = "allow";
    git(project, "init", "-q", "-b", "main");
    git(project, "config", "user.name", "Iara");
    git(project, "config", "user.email", "iara@northwind.example");
    commitAll(project, "start");
    git(project, "branch", "release");
    const model = await cloudModel(cloud);
    const created = await cloudCall("POST", "/api/code/sessions", {
      folderPath: project,
      runsOn: "desktop",
      deviceId: device,
      model,
      baseBranch: "release",
      text: "Fix totals",
    });
    const session = created.body.session as { id: string; workPath: string };
    await until(
      () => cloud.services.runner.isRunning(session.id),
      (running) => !running,
    );
    writeFileSync(join(session.workPath, "src", "total.ts"), "export const total = 2;\n");

    await cloudCall("POST", `/api/code/sessions/${session.id}/commit`, { message: "Fix the total" });
    const waiting = await until(
      async () => ((await cloudCall("GET", "/api/approvals")).body.approvals ?? []) as { id: string }[],
      (approvals) => approvals.length > 0,
    );
    await cloudCall("POST", `/api/approvals/${waiting[0]?.id}`, { decision: "allow_once" });
    const job = await until(
      async () => (await cloudCall("GET", `/api/code/sessions/${session.id}/git-job`)).body.job as { stage: string },
      (current) => current.stage === "done" || current.stage === "error",
    );

    expect(job).toMatchObject({ stage: "done", error: null });
    expect(git(session.workPath, "log", "-1", "--format=%s").trim()).toBe("Fix the total");
    expect(git(project, "log", "-1", "--format=%s").trim()).toBe("start");
    expect((await log.list()).map((entry) => entry.detail)).toEqual(
      expect.arrayContaining(["person: git add --all", "person: git commit --no-verify --message 'Fix the total'"]),
    );
    expect(onMac.asked).toEqual(
      expect.arrayContaining([
        { kind: "command", folder: expect.any(String), command: "git add --all" },
        { kind: "command", folder: expect.any(String), command: "git commit --no-verify --message 'Fix the total'" },
      ]),
    );
  });

  it("attaches a folder on the Mac to a chat the person already started on the cloud computer", async () => {
    const { project, cloud, cloudCall } = await sharedProject();
    const model = await cloudModel(cloud);
    const chat = await cloudCall("POST", "/api/conversations", { kind: "chat", model });
    const id = (chat.body.conversation as { id: string }).id;

    const attached = await cloudCall("POST", `/api/code/conversations/${id}/folder`, {
      folderPath: project,
      runsOn: "desktop",
      deviceId: device,
    });
    const files = await cloudCall("GET", `/api/code/sessions/${id}/files?path=src`);

    expect(attached.status).toBe(201);
    expect(attached.body.session).toMatchObject({
      runsOn: "desktop",
      device: { id: device, name: "Iara's MacBook" },
      folderMissing: false,
    });
    expect(files.body.entries).toEqual(expect.arrayContaining([expect.objectContaining({ name: "total.ts" })]));
  });

  it("refuses a folder the Mac does not share and a Mac that is not connected", async () => {
    const { outside, project, cloud, cloudCall } = await sharedProject();
    const model = await cloudModel(cloud);
    const start = (folderPath: string, deviceId: string) =>
      cloudCall("POST", "/api/code/sessions", { folderPath, runsOn: "desktop", deviceId, model, text: "Fix totals" });

    expect((await start(outside, device)).body).toEqual({ error: "mac_unavailable" });
    expect((await start(project, "dev_bbbbbbbbbbbbbbbb")).body).toEqual({ error: "mac_unavailable" });
  });
});

const fakeClaude = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
fs.writeFileSync(process.env.NORTHWIND_ARGS_FILE, JSON.stringify({
  args,
  mcpToken: process.env.POLEN_MCP_TOKEN ?? null,
  toolTimeout: process.env.MCP_TOOL_TIMEOUT ?? null,
  toolIdleTimeout: process.env.CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT ?? null,
}));
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  const at = args.indexOf("--mcp-config");
  let tools = "none";
  if (at >= 0) {
    const config = JSON.parse(fs.readFileSync(args[at + 1], "utf8"));
    const response = await fetch(config.mcpServers.polen.url, {
      method: "POST",
      headers: { authorization: "Bearer " + process.env.POLEN_MCP_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const answer = await response.json();
    tools = answer.result.tools.map((tool) => tool.name).join(",");
  }
  const said = JSON.parse(input.trim()).message.content;
  console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "tools=" + tools } } }));
  console.log(JSON.stringify({ type: "result", is_error: false, said }));
});
`;

function macWithClaude() {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), "polen-bin-")));
  cleanups.push(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "claude"), fakeClaude, { mode: 0o755 });
  const argsFile = join(bin, "args.json");
  const macEnv = () => ({ PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: bin, NORTHWIND_ARGS_FILE: argsFile });
  return { macEnv, argsFile };
}

const claudePlan: ExecutorPlan = {
  provider: "claude_code",
  label: "Claude Code",
  models: [{ modelId: "sonnet", label: "Sonnet", contextTokens: 200_000, supportsEffort: true, supportsImages: true }],
};

function claudeRun(bridge: ClaudeRun["bridge"]): ClaudeRun {
  return {
    variant: "chat",
    modelId: "sonnet",
    effort: null,
    system: "Answer in one line.",
    sessionId: "6f1c2a7e-4b8d-4c3e-9a51-2d7b8e0f1a34",
    resume: false,
    stdin: `${JSON.stringify({ type: "user", message: { role: "user", content: "Hi from Northwind" } })}\n`,
    bridge,
  };
}

describe("the CLI plan signed in on the Mac", () => {
  it("builds the Claude Code arguments with none of the CLI's own tools", () => {
    const args = claudeRunArgs(claudeRun(null), "/tmp/moss-mcp.json");

    expect(args).toEqual(
      expect.arrayContaining([
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "--permission-mode",
        "dontAsk",
      ]),
    );
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__polen");
    expect(ClaudeRun.safeParse({ ...claudeRun(null), modelId: "--dangerously-skip-permissions" }).success).toBe(false);
    expect(
      ClaudeRun.safeParse({ ...claudeRun(null), bridge: { path: "/api/settings", token: "t".repeat(20) } }).success,
    ).toBe(false);
  });

  it("lets only user messages with text, images and documents reach Claude Code on the Mac", () => {
    const user = (content: unknown, extra: Record<string, unknown> = {}) =>
      `${JSON.stringify({ type: "user", message: { role: "user", content }, ...extra })}\n`;
    const control = `${JSON.stringify({ type: "control_request", request_id: "req_1", request: { subtype: "interrupt" } })}\n`;
    const blocks = [
      { type: "text", text: "Totals for Northwind" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } },
      {
        type: "document",
        title: "q4-report.pdf",
        source: { type: "base64", media_type: "application/pdf", data: "JVBERi0=" },
      },
    ];

    const accepted = ClaudeRun.safeParse({
      ...claudeRun(null),
      stdin: user(blocks, { parent_tool_use_id: "toolu_1" }),
    });

    expect(accepted.data?.stdin).toBe(user(blocks));
    for (const stdin of [
      control,
      user("Hi from Northwind") + control,
      user([{ type: "tool_result", tool_use_id: "toolu_1", content: "done" }]),
      user([{ type: "image", source: { type: "url", url: "https://example.com/chart.png" } }]),
      user([{ type: "document", title: "notes.txt", source: { type: "text", media_type: "text/plain", data: "x" } }]),
      `${JSON.stringify({ type: "user", message: { role: "assistant", content: "Hi" } })}\n`,
      "not json\n",
      "",
    ]) {
      expect(ClaudeRun.safeParse({ ...claudeRun(null), stdin }).success, stdin).toBe(false);
    }
  });

  it("refuses a Claude Code run whose input holds anything but user messages, and never starts the CLI", async () => {
    const { macEnv, argsFile } = macWithClaude();
    const { hub, client, connected } = await setup({ macEnv });
    await client.start();
    await connected();
    const control = JSON.stringify({ type: "control_request", request_id: "req_1", request: { subtype: "interrupt" } });

    const launch = macClaudeLauncher(hub, device)(
      { ...claudeRun(null), stdin: `${control}\n` },
      new AbortController().signal,
    );

    await expect(launch.next()).rejects.toThrow("invalid");
    expect(existsSync(argsFile)).toBe(false);
  });

  it("shows the Mac's plan as a connection on its owner's cloud computer", async () => {
    const { client, cloud, connected } = await setup({ plans: [claudePlan] });
    await client.start();
    await connected();
    await planListed(cloud, desktopConnectionId(device, "claude_code"));

    expect(await cloud.services.connections.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: desktopConnectionId(device, "claude_code"),
          provider: "claude_code",
          kind: "plan",
          account: "Iara's MacBook",
        }),
      ]),
    );
    expect(
      await cloud.services.connections.findModel(desktopConnectionId(device, "claude_code"), "sonnet"),
    ).toMatchObject({
      label: "Sonnet",
    });
  });

  it("runs Claude Code on the Mac with a token of its own, and its tools reach the cloud through the channel", async () => {
    const { macEnv, argsFile } = macWithClaude();
    const { hub, client, connected } = await setup({ macEnv });
    await client.start();
    await connected();
    const bridge = new ToolBridge();
    const session = bridge.open({
      tools: [
        {
          definition: { name: "search_drive", description: "Search the Drive.", inputSchema: { properties: {} } },
          run: async () => ({ output: "nothing", isError: false }),
        },
      ],
      conversationId: "conv_northwind",
      signal: new AbortController().signal,
      onCall: () => undefined,
      onParts: () => undefined,
    });
    const bridges = new Hono();
    bridges.route("/mcp/turn", bridge.routes());
    hub.answerWith(executorAsks.mcp, (_device, input) => relayToolCall(bridges, input));

    const lines: unknown[] = [];
    const launch = macClaudeLauncher(hub, device)(
      claudeRun({ path: `/mcp/turn/${session.sessionId}`, token: session.token }),
      new AbortController().signal,
    );
    let next = await launch.next();
    while (!next.done) {
      lines.push(next.value);
      next = await launch.next();
    }
    const seen = JSON.parse(readFileSync(argsFile, "utf8")) as {
      args: string[];
      mcpToken: string | null;
      toolTimeout: string | null;
      toolIdleTimeout: string | null;
    };

    expect(next.value).toEqual({ code: 0, stderr: "" });
    expect(lines).toEqual([
      expect.objectContaining({
        type: "stream_event",
        event: expect.objectContaining({ delta: { type: "text_delta", text: "tools=search_drive" } }),
      }),
      expect.objectContaining({ type: "result", said: "Hi from Northwind" }),
    ]);
    expect(seen.args[seen.args.indexOf("--tools") + 1]).toBe("");
    expect(seen.mcpToken).toEqual(expect.any(String));
    expect(seen.mcpToken).not.toBe(session.token);
    expect(seen.toolTimeout).toBe("2147483647");
    expect(seen.toolIdleTimeout).toBe("0");
  });

  it("waits on a tool call relayed from the Mac as long as a timer can, so a request is never cut short", async () => {
    const asked: { timeoutMs: number }[] = [];
    const relay = new McpRelay({
      ask: async (_op, _input, options) => {
        asked.push(options);
        return { ok: true, value: { status: 200, contentType: "application/json", body: "{}" } };
      },
      baseUrl: () => "http://127.0.0.1:4100",
    });
    const opened = relay.open({ path: "/mcp/turn/northwind01", token: "t".repeat(20) });
    const routes = new Hono();
    routes.route("/executor-mcp", relay.routes());

    const response = await routes.request(new URL(opened.url).pathname, {
      method: "POST",
      headers: { authorization: `Bearer ${opened.token}` },
      body: "{}",
    });

    expect(response.status).toBe(200);
    expect(asked).toEqual([{ timeoutMs: 2_147_483_647 }]);
  });

  it("answers a chat turn on the cloud computer with the Mac's plan", async () => {
    const { macEnv, argsFile } = macWithClaude();
    const { client, cloud, connected } = await setup({ macEnv, plans: [claudePlan] });
    await client.start();
    await connected();
    const id = desktopConnectionId(device, "claude_code");
    const adapter = cloud.services.connections.adapterFor({ id, provider: "claude_code", baseUrl: null });

    const events: unknown[] = [];
    for await (const event of adapter.stream({
      modelId: "sonnet",
      system: "Answer in one line.",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi from Northwind" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: true,
      webSearch: true,
      conversationId: "conv_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    const seen = JSON.parse(readFileSync(argsFile, "utf8")) as { args: string[] };

    expect(await adapter.check()).toEqual({ ok: true, account: null });
    expect(events).toEqual(expect.arrayContaining([{ type: "text", text: "tools=none" }]));
    expect(seen.args[seen.args.indexOf("--tools") + 1]).toBe("");
    expect(seen.args).not.toContain("WebFetch");
  });

  it("refuses a tool call to the cloud without the run's own token", async () => {
    const { hub, client, connected, relay } = await setup();
    await client.start();
    await connected();
    const opened = relay.open({ path: "/mcp/turn/abcdefgh12345678", token: "t".repeat(32) });
    hub.answerWith(executorAsks.mcp, async () => ({ status: 200, contentType: "application/json", body: "{}" }));
    const post = (token: string) =>
      fetch(opened.url, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "{}" });

    expect((await post("wrong-token")).status).toBe(401);
    expect((await post(opened.token)).status).toBe(200);
    opened.close();
    expect((await post(opened.token)).status).toBe(401);
  });
});

describe("the history from before the link", () => {
  it("sends this Mac's conversations once the person says yes on the Mac, and keeps the anonymous ones", async () => {
    const { client, connected, cloud, cloudCall, onMac, mac } = await setup();
    const chats = mac.services.repository;
    const kept = await chats.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    await chats.updateConversation(kept.id, { title: "Q4 pricing" });
    await chats.insertMessage({
      conversationId: kept.id,
      seq: 0,
      role: "user",
      parts: [{ type: "text", text: "Draft the Northwind price list" }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const notes = await mac.services.files.save({
      name: "notes.txt",
      mime: "text/plain",
      bytes: Buffer.from("Northwind notes"),
      conversationId: kept.id,
    });
    const anonymous = await chats.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
      incognito: true,
    });
    await client.start();
    await connected();

    const refused = await cloudCall("POST", `/api/executor/desktops/${device}/history`);
    onMac.answer = "allow";
    const sent = await cloudCall("POST", `/api/executor/desktops/${device}/history`);

    expect(refused).toEqual({ status: 403, body: { error: "denied_on_mac" } });
    expect(onMac.asked[0]).toEqual({ kind: "history", conversations: 1 });
    expect(sent.status).toBe(200);
    expect(sent.body.imported).toMatchObject({ conversations: 1, files: 1 });
    expect((await cloud.services.repository.getConversation(kept.id))?.title).toBe("Q4 pricing");
    expect(await cloud.services.repository.getConversation(anonymous.id)).toBeNull();
    expect(JSON.stringify(await cloud.services.repository.listMessages(kept.id))).toContain(
      "Draft the Northwind price list",
    );
    expect(readFileSync(join(cloud.config.dataDir, "files", notes.id), "utf8")).toBe("Northwind notes");
  });
});

const fakeCodex = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
let input = "";
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  fs.writeFileSync(process.env.NORTHWIND_ARGS_FILE, JSON.stringify({ args, mcpToken: process.env.POLEN_MCP_TOKEN ?? null, input }));
  const servers = args.find((arg) => arg.startsWith("mcp_servers=")) ?? "";
  const url = /url = "([^"]+)"/.exec(servers);
  let tools = "none";
  if (url) {
    const response = await fetch(url[1], {
      method: "POST",
      headers: { authorization: "Bearer " + process.env.POLEN_MCP_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const answer = await response.json();
    tools = answer.result.tools.map((tool) => tool.name).join(",");
  }
  console.log(JSON.stringify({ type: "thread.started", thread_id: "thread-northwind-0001" }));
  console.log(JSON.stringify({ type: "item.completed", item: { id: "item_1", type: "agent_message", text: "tools=" + tools } }));
  console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 12, output_tokens: 3 } }));
});
`;

function macWithCodex() {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), "polen-bin-")));
  cleanups.push(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "codex"), fakeCodex, { mode: 0o755 });
  const argsFile = join(bin, "args.json");
  const macEnv = () => ({ PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: bin, NORTHWIND_ARGS_FILE: argsFile });
  return { macEnv, argsFile };
}

const codexPlan: ExecutorPlan = {
  provider: "codex",
  label: "Codex",
  models: [
    { modelId: "gpt-5.5", label: "GPT-5.5", contextTokens: 400_000, supportsEffort: true, supportsImages: true },
  ],
};

function codexRun(bridge: CodexRun["bridge"]): CodexRun {
  return {
    variant: "chat",
    modelId: "gpt-5.5",
    effort: "low",
    folder: "0123456789abcdef0123456789abcdef",
    resumeId: null,
    stdin: "Hi from Northwind",
    images: [],
    bridge,
  };
}

describe("the Codex plan signed in on the Mac", () => {
  it("builds the Codex arguments with none of the CLI's own tools, and refuses odd input", () => {
    const args = codexRunArgs(codexRun(null), { cwd: "/tmp/codex", images: [], bridgeUrl: null });
    const withBridge = codexRunArgs(codexRun(null), {
      cwd: "/tmp/codex",
      images: [],
      bridgeUrl: "http://127.0.0.1:4100/executor-mcp/abc",
    });

    expect(args).toEqual(
      expect.arrayContaining([
        "features.shell_tool=false",
        "features.unified_exec=false",
        "tools.view_image=false",
        "tools.web_search=false",
        "notify=[]",
        'approval_policy="never"',
        "mcp_servers={}",
      ]),
    );
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(args[args.indexOf("--cd") + 1]).toBe("/tmp/codex");
    expect(withBridge.find((arg) => arg.startsWith("mcp_servers="))).toBe(
      'mcp_servers={ polen = { url = "http://127.0.0.1:4100/executor-mcp/abc", bearer_token_env_var = "POLEN_MCP_TOKEN", tool_timeout_sec = 2147483 } }',
    );
    expect(CodexRun.safeParse({ ...codexRun(null), modelId: "--yolo" }).success).toBe(false);
    expect(CodexRun.safeParse({ ...codexRun(null), resumeId: "--last" }).success).toBe(false);
    expect(CodexRun.safeParse({ ...codexRun(null), folder: "../../etc" }).success).toBe(false);
    expect(
      CodexRun.safeParse({ ...codexRun(null), bridge: { path: "/api/settings", token: "t".repeat(20) } }).success,
    ).toBe(false);
  });

  it("shares Claude Code and Codex when each is signed in on the Mac, and shows the Codex plan on the cloud computer", async () => {
    const { client, cloud, connected } = await setup({ plans: [codexPlan] });
    await client.start();
    await connected();
    await planListed(cloud, desktopConnectionId(device, "codex"));

    expect(
      macPlansOf([
        { provider: "codex", kind: "plan", status: "ready", label: "Codex" },
        { provider: "claude_code", kind: "plan", status: "signed_out", label: "Claude Code" },
      ]).map((plan) => plan.provider),
    ).toEqual(["codex"]);
    expect(await cloud.services.connections.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: desktopConnectionId(device, "codex"),
          provider: "codex",
          kind: "plan",
          account: "Iara's MacBook",
        }),
      ]),
    );
  });

  it("runs Codex on the Mac with a token of its own, and its tools reach the cloud through the channel", async () => {
    const { macEnv, argsFile } = macWithCodex();
    const { hub, client, connected } = await setup({ macEnv });
    await client.start();
    await connected();
    const bridge = new ToolBridge();
    const session = bridge.open({
      tools: [
        {
          definition: { name: "search_drive", description: "Search the Drive.", inputSchema: { properties: {} } },
          run: async () => ({ output: "nothing", isError: false }),
        },
      ],
      conversationId: "conv_northwind",
      signal: new AbortController().signal,
      onCall: () => undefined,
      onParts: () => undefined,
    });
    const bridges = new Hono();
    bridges.route("/mcp/turn", bridge.routes());
    hub.answerWith(executorAsks.mcp, (_device, input) => relayToolCall(bridges, input));

    const lines: unknown[] = [];
    const launch = macCodexLauncher(hub, device)(
      codexRun({ path: `/mcp/turn/${session.sessionId}`, token: session.token }),
      new AbortController().signal,
    );
    let next = await launch.next();
    while (!next.done) {
      lines.push(next.value);
      next = await launch.next();
    }
    const seen = JSON.parse(readFileSync(argsFile, "utf8")) as {
      args: string[];
      mcpToken: string | null;
      input: string;
    };

    expect(next.value).toEqual({ code: 0, stderr: "" });
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "item.completed",
          item: expect.objectContaining({ text: "tools=search_drive" }),
        }),
      ]),
    );
    expect(seen.input).toBe("Hi from Northwind");
    expect(seen.args).toEqual(expect.arrayContaining(["features.shell_tool=false", "tools.view_image=false"]));
    expect(seen.mcpToken).toEqual(expect.any(String));
    expect(seen.mcpToken).not.toBe(session.token);
  });

  it("answers a chat turn on the cloud computer with the Mac's Codex", async () => {
    const { macEnv, argsFile } = macWithCodex();
    const { client, cloud, connected } = await setup({ macEnv, plans: [codexPlan] });
    await client.start();
    await connected();
    const id = desktopConnectionId(device, "codex");
    const adapter = cloud.services.connections.adapterFor({ id, provider: "codex", baseUrl: null });

    const events: unknown[] = [];
    for await (const event of adapter.stream({
      modelId: "gpt-5.5",
      system: "Answer in one line.",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi from Northwind" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: "max",
      supportsEffort: true,
      webSearch: true,
      conversationId: "conv_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }
    const seen = JSON.parse(readFileSync(argsFile, "utf8")) as { args: string[]; input: string };

    expect(await adapter.check()).toEqual({ ok: true, account: null });
    expect(events).toEqual(expect.arrayContaining([{ type: "text", text: "tools=none" }]));
    expect(seen.input).toContain("Hi from Northwind");
    expect(seen.args).toEqual(expect.arrayContaining(['model_reasoning_effort="high"', "tools.web_search=false"]));
    expect(seen.args).not.toContain("--search");
  });
});

const ollamaPlan: ExecutorPlan = {
  provider: "ollama",
  label: "Ollama",
  models: [
    { modelId: "qwen3:8b", label: "Qwen3 8B", contextTokens: null, supportsEffort: false, supportsImages: false },
  ],
};

const localServer = (baseUrl: string): LocalServer => ({
  id: "con_ollama",
  provider: "ollama",
  kind: "local",
  status: "ready",
  label: "Ollama",
  baseUrl,
});

async function macModelServer() {
  const seen: { method: string; path: string; body: string }[] = [];
  const chunk = (delta: Record<string, unknown>, finish: string | null) =>
    `data: ${JSON.stringify({
      id: "c1",
      object: "chat.completion.chunk",
      created: 0,
      model: "qwen3:8b",
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString("utf8")));
    request.on("end", () => {
      seen.push({ method: request.method ?? "", path: request.url ?? "", body });
      if (request.url === "/v1/models") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "qwen3:8b", object: "model", created: 0, owned_by: "library" }],
          }),
        );
        return;
      }
      if (request.url === "/v1/chat/completions") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(chunk({ role: "assistant", content: "Hello from the Mac" }, null));
        response.write(chunk({}, "stop"));
        response.end("data: [DONE]\n\n");
        return;
      }
      response.writeHead(404);
      response.end();
    });
  });
  const port = await listen(server);
  return { seen, baseUrl: `http://127.0.0.1:${port}/v1` };
}

describe("the local models on the Mac", () => {
  it("shares only a model server on the Mac itself, with its models", () => {
    const models = [
      {
        connectionId: "con_ollama",
        provider: "ollama",
        modelId: "qwen3:8b",
        label: "Qwen3 8B",
        contextTokens: null,
        inputPerMillionUsd: null,
        outputPerMillionUsd: null,
        efforts: [],
        defaultEffort: null,
        supportsImages: false,
        supportsTools: true,
        recommended: false,
      },
    ];

    expect(macLocalPlans([localServer("http://127.0.0.1:11434/v1")], models)).toEqual([ollamaPlan]);
    expect(macLocalPlans([localServer("http://192.168.0.10:11434/v1")], models)).toEqual([]);
    expect(macLocalPlans([{ ...localServer("http://127.0.0.1:11434/v1"), status: "error" }], models)).toEqual([]);
    expect(loopbackBase("http://user:secret@127.0.0.1:11434/v1")).toBeNull();
    expect(loopbackBase("file:///etc/hosts")).toBeNull();
    expect(loopbackBase("http://[::1]:1234/v1")?.port).toBe("1234");
  });

  it("answers a chat turn on the cloud computer with a model running on the Mac", async () => {
    const { seen, baseUrl } = await macModelServer();
    const { client, cloud, connected } = await setup({ plans: [ollamaPlan], localServers: [localServer(baseUrl)] });
    await client.start();
    await connected();
    const id = desktopConnectionId(device, "ollama");
    await planListed(cloud, id);
    const adapter = cloud.services.connections.adapterFor({ id, provider: "ollama", baseUrl: null });

    const events: unknown[] = [];
    for await (const event of adapter.stream({
      modelId: "qwen3:8b",
      system: "Answer in one line.",
      turns: [{ role: "user", blocks: [{ type: "text", text: "Hi from Northwind" }], seq: 1 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: "conv_northwind",
      toolBridge: null,
      signal: new AbortController().signal,
    })) {
      events.push(event);
    }

    expect((await cloud.services.connections.get(id))?.kind).toBe("local");
    expect(await adapter.check()).toEqual({ ok: true, account: null });
    expect(events).toEqual(expect.arrayContaining([{ type: "text", text: "Hello from the Mac" }]));
    const chat = seen.find((request) => request.path === "/v1/chat/completions");
    expect(chat?.method).toBe("POST");
    expect(JSON.parse(chat?.body ?? "{}")).toMatchObject({ model: "qwen3:8b", stream: true });
  });

  it("refuses a model server outside the Mac and anything but listing models and chatting", async () => {
    const outside = await setup({ localServers: [localServer("http://192.168.0.10:11434/v1")] });
    await outside.client.start();
    await outside.connected();
    const { baseUrl } = await macModelServer();
    const inside = await setup({ localServers: [localServer(baseUrl)] });
    await inside.client.start();
    await inside.connected();

    expect(
      await outside.hub.call(device, executorOps.local, { provider: "ollama", request: "models", body: null }),
    ).toEqual({ ok: false, refusal: "unsupported" });
    expect(
      await inside.hub.call(device, executorOps.local, { provider: "ollama", request: "pull", body: null }),
    ).toEqual({ ok: false, refusal: "invalid" });
    expect(
      await inside.hub.call(device, executorOps.local, { provider: "ollama", request: "chat", body: "not json" }),
    ).toEqual({ ok: false, refusal: "invalid" });
  });
});

function fakeMacBrowser() {
  const seen: { conversationId: string; input: unknown }[] = [];
  const browser: SharedBrowser = {
    toolWith: (approvals) => ({
      definition: { name: "browser", description: "", inputSchema: { properties: {} } },
      run: async (input, context) => {
        seen.push({ conversationId: context.conversationId, input });
        const action = (input as { action?: string }).action;
        if (action !== "click")
          return { output: "Page: Northwind Shop (https://shop.northwind.example/)", isError: false };
        const decision = await approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "publish",
            title: 'Buy on shop.northwind.example: "Buy now"?',
            message: {
              key: "code.browser.approval.commit",
              params: { site: "shop.northwind.example", label: "Buy now" },
            },
            detail: 'shop.northwind.example · "Buy now"',
            source: "browser",
            scopeKey: "browser-submit:shop.northwind.example",
          },
          context.signal,
        );
        return decision === "deny"
          ? { output: "The person said no. Nothing was sent.", isError: true }
          : { output: 'Clicked "Buy now".', isError: false };
      },
    }),
  };
  return { browser, seen };
}

describe("the Mac's browser, used from the cloud computer", () => {
  it("reads a page in the Mac's browser and brings back only its text", async () => {
    const { browser, seen } = fakeMacBrowser();
    const { hub, client, connected, onMac } = await setup({ browser });
    await client.start();
    await connected();
    const tool = macBrowserTool({ hub, deviceFor: async () => device });

    const result = await tool.run(
      { action: "read" },
      { conversationId: "conv_northwind", signal: new AbortController().signal },
    );

    expect(result).toEqual({ output: "Page: Northwind Shop (https://shop.northwind.example/)", isError: false });
    expect(seen).toEqual([{ conversationId: `cloud-${browserFolder("conv_northwind")}`, input: { action: "read" } }]);
    expect(onMac.asked).toEqual([]);
  });

  it("buys only after a yes in the Mac's own dialog", async () => {
    const { browser } = fakeMacBrowser();
    const { hub, client, connected, onMac } = await setup({ browser });
    await client.start();
    await connected();
    const tool = macBrowserTool({ hub, deviceFor: async () => device });
    const click = () =>
      tool.run(
        { action: "click", ref: "e3" },
        { conversationId: "conv_northwind", signal: new AbortController().signal },
      );

    const refused = await click();
    onMac.answer = "allow";
    const bought = await click();

    expect(refused).toEqual({ output: "The person said no. Nothing was sent.", isError: true });
    expect(bought).toEqual({ output: 'Clicked "Buy now".', isError: false });
    expect(onMac.asked).toHaveLength(2);
    expect(onMac.asked[0]).toMatchObject({
      kind: "browser",
      message: { key: "code.browser.approval.commit", params: { site: "shop.northwind.example", label: "Buy now" } },
    });
    const [first] = onMac.asked;
    if (!first) throw new Error("the Mac did not ask");
    const text = executorQuestionText(first, ["pt-BR"]);
    expect(text.detail).toContain("navegador deste computador");
    expect(text.detail).toContain('"Buy now"');
  });

  it("says plainly when the Mac has no browser, or nobody can answer there", async () => {
    const noBrowser = await setup();
    await noBrowser.client.start();
    await noBrowser.connected();
    const { browser } = fakeMacBrowser();
    const nobodyThere = await setup({ browser, canAsk: false });
    await nobodyThere.client.start();
    await nobodyThere.connected();
    const read = { action: "read" };
    const context = { conversationId: "conv_northwind", signal: new AbortController().signal };

    expect(await macBrowserTool({ hub: noBrowser.hub, deviceFor: async () => device }).run(read, context)).toEqual({
      output: "The browser is not ready on the computer.",
      isError: true,
    });
    expect(
      await macBrowserTool({ hub: nobodyThere.hub, deviceFor: async () => null }).run(read, context),
    ).toMatchObject({
      isError: true,
    });
  });
});

function fakeUserBrowser(start: UserBrowserState) {
  const state = { current: start };
  const seen: { conversationId: string; input: unknown }[] = [];
  const toolsWith = (approvals: UserBrowserApprovals): ToolHandler[] => [
    {
      definition: {
        name: "user_browser_read",
        description: "Read the page of a tab",
        inputSchema: { type: "object", properties: { tab: { type: "string" } } },
      },
      run: async (input, context) => {
        seen.push({ conversationId: context.conversationId, input });
        return { output: "Northwind Shop · Orders", isError: false };
      },
    },
    {
      definition: {
        name: "user_browser_act",
        description: "Act on a tab",
        inputSchema: { type: "object", properties: { tab: { type: "string" } } },
      },
      run: async (input, context) => {
        seen.push({ conversationId: context.conversationId, input });
        const decision = await approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "publish",
            title: 'Send on shop.northwind.example: "Send"?',
            message: { key: "code.browser.approval.submit", params: { site: "shop.northwind.example", label: "Send" } },
            detail: 'shop.northwind.example · "Send"',
            source: "browser",
            scopeKey: "user-browser-submit:shop.northwind.example",
          },
          context.signal,
        );
        return decision === "deny"
          ? { output: "The person said no.", isError: true }
          : { output: "Sent.", isError: false };
      },
    },
    {
      definition: {
        name: "user_browser_open",
        description: "Open a site in a new tab",
        inputSchema: { type: "object", properties: { url: { type: "string" } } },
      },
      run: async (input, context) => {
        const decision = await approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "network",
            title: "Open shop.northwind.example in your browser?",
            message: { key: "code.userBrowser.approval.site", params: { site: "shop.northwind.example" } },
            detail: "https://shop.northwind.example/",
            source: "browser",
            remember: async () => undefined,
            scopeKey: "user-browser-site:shop.northwind.example",
          },
          context.signal,
        );
        return { output: decision, isError: decision === "deny" };
      },
    },
  ];
  const host: UserBrowserHost = {
    state: async () => ({ state: state.current, browser: state.current === "ready" ? "Chrome/150" : null }),
    tools: async (approvals) => toolsWith(approvals),
    setup: (approvals) => ({
      definition: { name: "user_browser_setup", description: "", inputSchema: { type: "object" } },
      run: async (_input, context) => {
        const decision = await approvals.request(
          {
            conversationId: context.conversationId,
            messageId: null,
            kind: "tool",
            title: "Let the agent use your browser?",
            message: { key: "code.userBrowser.approval.setup", params: {} },
            detail: "check the order status",
            source: "browser",
            scopeKey: "user-browser-setup",
          },
          context.signal,
        );
        if (decision === "deny") return { output: "The person said no.", isError: true };
        state.current = "ready";
        return { output: "The person's browser is connected.", isError: false, addTools: toolsWith(approvals) };
      },
    }),
  };
  return { host, state, seen };
}

const turn = {} as TurnRequest;

describe("the person's own browser on their computer, used from the cloud computer", () => {
  it("reads a page in the person's browser and asks on their computer before sending", async () => {
    const { host, seen } = fakeUserBrowser("ready");
    const { hub, client, connected, onMac } = await setup({ userBrowser: host });
    await client.start();
    await connected();
    const contributed = await remoteUserBrowserContributor({ hub, allowed: async () => true })("conv_orders", turn);
    const tool = (name: string) => {
      const found = contributed.tools.find((candidate) => candidate.definition.name === name);
      if (!found) throw new Error(`no ${name}`);
      return found;
    };
    const context = { conversationId: "conv_orders", signal: new AbortController().signal };

    const read = await tool("user_browser_read").run({ tab: "t1" }, context);
    const refused = await tool("user_browser_act").run({ tab: "t1", action: "click", ref: 3 }, context);
    onMac.answer = "allow";
    const sent = await tool("user_browser_act").run({ tab: "t1", action: "click", ref: 3 }, context);

    expect(contributed.tools.map((candidate) => candidate.definition.name)).toEqual([
      "user_browser_read",
      "user_browser_act",
      "user_browser_open",
    ]);
    expect(contributed.instructions.join(" ")).toContain('"Iara\'s MacBook"');
    expect(read).toEqual({ output: "Northwind Shop · Orders", isError: false });
    expect(refused).toEqual({ output: "The person said no.", isError: true });
    expect(sent).toEqual({ output: "Sent.", isError: false });
    expect(seen[0]).toEqual({ conversationId: `cloud-${userBrowserFolder("conv_orders")}`, input: { tab: "t1" } });
    expect(onMac.asked).toHaveLength(2);
    const [first] = onMac.asked;
    if (!first) throw new Error("the Mac did not ask");
    expect(first).toMatchObject({ kind: "user_browser", message: { key: "code.browser.approval.submit" } });
    const text = executorQuestionText(first, ["pt-BR"]);
    expect(text.detail).toContain("seu próprio navegador, neste computador");
    expect(text.detail).toContain('"Send"');
  });

  it("lets the person always allow a site from their computer, and only where the card offers it", async () => {
    const { host } = fakeUserBrowser("ready");
    const { hub, client, connected, onMac } = await setup({ userBrowser: host });
    await client.start();
    await connected();
    const contributed = await remoteUserBrowserContributor({ hub, allowed: async () => true })("conv_orders", turn);
    const tool = (name: string) => {
      const found = contributed.tools.find((candidate) => candidate.definition.name === name);
      if (!found) throw new Error(`no ${name}`);
      return found;
    };
    const context = { conversationId: "conv_orders", signal: new AbortController().signal };

    onMac.answer = "always";
    const opened = await tool("user_browser_open").run({ url: "https://shop.northwind.example/" }, context);
    const sent = await tool("user_browser_act").run({ tab: "t1", action: "click", ref: 3 }, context);

    expect(opened).toEqual({ output: "allow_always", isError: false });
    expect(sent).toEqual({ output: "Sent.", isError: false });
    expect(onMac.asked.map((question) => (question.kind === "user_browser" ? question.always : null))).toEqual([
      true,
      false,
    ]);
    const [siteQuestion] = onMac.asked;
    if (!siteQuestion) throw new Error("the computer did not ask");
    const text = executorQuestionText(siteQuestion, ["pt-BR"]);
    expect([text.allow, text.always, text.deny]).toEqual(["Permitir uma vez", "Sempre permitir neste site", "Negar"]);
  });

  it("offers to turn it on, asks on the computer, and hands over the tools once it connects", async () => {
    const { host } = fakeUserBrowser("off");
    const { hub, client, connected, onMac } = await setup({ userBrowser: host });
    await client.start();
    await connected();
    onMac.answer = "allow";
    const contributed = await remoteUserBrowserContributor({ hub, allowed: async () => true })("conv_orders", turn);
    const [setupTool] = contributed.tools;
    if (!setupTool) throw new Error("no setup tool");

    const result = await setupTool.run(
      { reason: "check the order status" },
      { conversationId: "conv_orders", signal: new AbortController().signal },
    );

    expect(setupTool.definition.name).toBe("user_browser_setup");
    expect(contributed.instructions.join(" ")).toContain("It is off now.");
    expect(result).toMatchObject({ output: "The person's browser is connected.", isError: false });
    expect(result.addTools?.map((candidate) => candidate.definition.name)).toEqual([
      "user_browser_read",
      "user_browser_act",
      "user_browser_open",
    ]);
    expect(onMac.asked).toEqual([
      {
        kind: "user_browser",
        message: { key: "code.userBrowser.approval.setup", params: {} },
        title: "Let the agent use your browser?",
        detail: "check the order status",
        always: false,
      },
    ]);
  });

  it("refuses a call when the browser on the computer was turned off after the turn started", async () => {
    const { host, state, seen } = fakeUserBrowser("ready");
    const { hub, client, connected } = await setup({ userBrowser: host });
    await client.start();
    await connected();
    const contributed = await remoteUserBrowserContributor({ hub, allowed: async () => true })("conv_orders", turn);
    state.current = "off";

    const result = await contributed.tools[0]?.run(
      { tab: "t1" },
      { conversationId: "conv_orders", signal: new AbortController().signal },
    );

    expect(result).toEqual({
      output: "The person's browser on their computer is off or not connected. Call user_browser_setup.",
      isError: true,
    });
    expect(seen).toEqual([]);
  });

  it("offers nothing when the company or the computer's company forbids it", async () => {
    const { host } = fakeUserBrowser("not_allowed");
    const forbidden = await setup({ userBrowser: host });
    await forbidden.client.start();
    await forbidden.connected();
    const empty = { instructions: [], tools: [] };

    expect(await remoteUserBrowserContributor({ hub: forbidden.hub, allowed: async () => false })("c", turn)).toEqual(
      empty,
    );
    expect(await remoteUserBrowserContributor({ hub: forbidden.hub, allowed: async () => true })("c", turn)).toEqual(
      empty,
    );
  });

  it("tells how to connect the computer when none is connected, and to update an older desktop app", async () => {
    const nothingConnected = await setup();
    const older = await setup();
    await older.client.start();
    await older.connected();

    const connect = await remoteUserBrowserContributor({ hub: nothingConnected.hub, allowed: async () => true })(
      "c",
      turn,
    );
    const update = await remoteUserBrowserContributor({ hub: older.hub, allowed: async () => true })("c", turn);
    const forbidden = await remoteUserBrowserContributor({ hub: nothingConnected.hub, allowed: async () => false })(
      "c",
      turn,
    );

    expect(connect.tools).toEqual([]);
    expect(connect.instructions.join(" ")).toContain('"This computer"');
    expect(connect.instructions.join(" ")).toContain('"Este computador"');
    expect(connect.instructions.join(" ")).toContain("Let your company's Pólen work on this computer");
    expect(connect.instructions.join(" ")).toContain("call open_settings with the page this_computer");
    expect(update).toEqual({
      instructions: [expect.stringContaining("is too old to use their own web browser")],
      tools: [],
    });
    expect(forbidden).toEqual({ instructions: [], tools: [] });
  });
});
