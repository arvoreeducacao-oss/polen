import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deriveComputerKey, deriveDriveKey, deriveOrgKey } from "@polen/identity";
import type { AgentComputerSpec } from "@polen/shared";
import { computerNameFor } from "../computers.ts";
import { FilePersonStore } from "../push/store.ts";
import { DockerApi, socketTransport, splitImageReference, type DockerRequest, type DockerResponse } from "./client.ts";
import { DockerComputers, updateWhenIdleMs, wakeBeforeTaskMs } from "./computers.ts";
import { FileComputerRecords, MemoryComputerRecords } from "./records.ts";
import { renderComputer, type ContainerBody, type DockerComputerSettings } from "./spec.ts";

const issuer = "https://accounts.google.com";
const master = randomBytes(32);
const driveMaster = randomBytes(32);
const orgMaster = randomBytes(32);
const ada = { sub: "1001", email: "Ada@northwind.example.com", name: "Ada" };
const adaComputer = computerNameFor(issuer, ada);
const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const settings: DockerComputerSettings = {
  computerImage: "registry.example.com/moss-computer:1.0.0",
  workbenchImage: "registry.example.com/moss-workbench:1.0.0",
  port: 4310,
  publicOrigin: "https://polen.northwind.example.com",
  gatewayUrl: "http://gateway:8080",
  driveUrl: null,
  orgUrl: "http://org:8091",
  githubClientId: null,
  internalHosts: null,
  network: "moss-computers",
  profiles: { internet: ["moss-egress"], vault: ["moss-vault"] },
  defaultProfile: null,
  engineMemoryBytes: 2048 * 1024 * 1024,
  workbenchMemoryBytes: 4096 * 1024 * 1024,
  workbenchPids: 2048,
};

type FakeContainer = { id: string; name: string; body: ContainerBody; running: boolean; networks: string[] };

function fakeDocker(options: { internal?: boolean; images?: string[] } = {}) {
  const containers = new Map<string, FakeContainer>();
  const volumes = new Map<string, Record<string, unknown>>();
  const networks = new Map<string, { Name: string; Internal: boolean }>([
    ["moss-computers", { Name: "moss-computers", Internal: options.internal ?? true }],
    ["moss-egress", { Name: "moss-egress", Internal: false }],
    ["moss-vault", { Name: "moss-vault", Internal: true }],
  ]);
  const images = new Set(options.images ?? [settings.computerImage, settings.workbenchImage]);
  const calls: string[] = [];
  const failing = new Set<string>();
  let next = 0;
  const reply = (status: number, body: unknown = null): DockerResponse => ({ status, body });
  const transport = async (request: DockerRequest): Promise<DockerResponse> => {
    const url = new URL(request.path, "http://docker");
    const path = decodeURIComponent(url.pathname);
    calls.push(`${request.method} ${path}`);
    if (failing.has(`${request.method} ${path}`)) return reply(500);
    let match: RegExpMatchArray | null;
    if (request.method === "POST" && path === "/containers/create") {
      const name = url.searchParams.get("name") ?? "";
      if (containers.has(name)) return reply(409);
      const body = request.body as ContainerBody;
      if (!images.has(body.Image)) return reply(404);
      next += 1;
      containers.set(name, { id: `c${next}`, name, body, running: false, networks: [body.HostConfig.NetworkMode] });
      return reply(201, { Id: `c${next}` });
    }
    if (request.method === "GET" && path === "/containers/json") {
      const filters = JSON.parse(url.searchParams.get("filters") ?? "{}") as { label?: string[] };
      const [key, value] = (filters.label?.[0] ?? "").split("=");
      return reply(
        200,
        [...containers.values()]
          .filter((container) => key && container.body.Labels[key] === value)
          .map((container) => ({
            Id: container.id,
            Names: [`/${container.name}`],
            State: container.running ? "running" : "exited",
            Labels: container.body.Labels,
            NetworkSettings: { Networks: Object.fromEntries(container.networks.map((network) => [network, {}])) },
          })),
      );
    }
    if ((match = path.match(/^\/containers\/([^/]+)\/json$/))) {
      const container = containers.get(match[1] ?? "");
      if (!container) return reply(404);
      return reply(200, {
        Id: container.id,
        State: { Running: container.running, Status: container.running ? "running" : "exited" },
        Config: { Labels: container.body.Labels },
        NetworkSettings: { Networks: Object.fromEntries(container.networks.map((network) => [network, {}])) },
      });
    }
    if ((match = path.match(/^\/containers\/([^/]+)\/start$/))) {
      const container = containers.get(match[1] ?? "");
      if (!container) return reply(404);
      if (container.running) return reply(304);
      const mode = container.body.HostConfig.NetworkMode;
      if (mode.startsWith("container:") && !containers.get(mode.slice("container:".length))?.running) return reply(409);
      container.running = true;
      return reply(204);
    }
    if ((match = path.match(/^\/containers\/([^/]+)\/stop$/))) {
      const container = containers.get(match[1] ?? "");
      if (!container) return reply(404);
      if (!container.running) return reply(304);
      container.running = false;
      return reply(204);
    }
    if (request.method === "DELETE" && (match = path.match(/^\/containers\/([^/]+)$/))) {
      if (!containers.delete(match[1] ?? "")) return reply(404);
      return reply(204);
    }
    if (request.method === "POST" && (match = path.match(/^\/networks\/([^/]+)\/connect$/))) {
      const network = networks.get(match[1] ?? "");
      const body = request.body as { Container: string };
      const container = containers.get(body.Container);
      if (!network || !container) return reply(404);
      container.networks.push(network.Name);
      return reply(200);
    }
    if (request.method === "POST" && (match = path.match(/^\/networks\/([^/]+)\/disconnect$/))) {
      const body = request.body as { Container: string };
      const container = containers.get(body.Container);
      if (!networks.has(match[1] ?? "") || !container) return reply(404);
      container.networks = container.networks.filter((network) => network !== match?.[1]);
      return reply(200);
    }
    if (request.method === "GET" && (match = path.match(/^\/networks\/([^/]+)$/))) {
      const network = networks.get(match[1] ?? "");
      return network ? reply(200, network) : reply(404);
    }
    if (request.method === "POST" && path === "/volumes/create") {
      const body = request.body as { Name: string };
      if (!volumes.has(body.Name)) volumes.set(body.Name, request.body as Record<string, unknown>);
      return reply(201, body);
    }
    if (request.method === "DELETE" && (match = path.match(/^\/volumes\/([^/]+)$/))) {
      if (!volumes.delete(match[1] ?? "")) return reply(404);
      return reply(204);
    }
    if (request.method === "GET" && (match = path.match(/^\/images\/(.+)\/json$/))) {
      return images.has(match[1] ?? "") ? reply(200, {}) : reply(404);
    }
    if (request.method === "POST" && path === "/images/create") {
      images.add(`${url.searchParams.get("fromImage")}:${url.searchParams.get("tag")}`);
      return reply(200);
    }
    return reply(500);
  };
  return { api: new DockerApi({ transport }), containers, volumes, networks, images, calls, failing };
}

function computers(
  docker: ReturnType<typeof fakeDocker>,
  overrides: Partial<ConstructorParameters<typeof DockerComputers>[0]> = {},
) {
  const lines: string[] = [];
  const instance = new DockerComputers({
    api: docker.api,
    records: new MemoryComputerRecords(),
    issuer,
    settings,
    identityMasterKey: master,
    driveMasterKey: driveMaster,
    orgMasterKey: orgMaster,
    idleSeconds: 30 * 60,
    probe: async () => true,
    log: (line) => lines.push(line),
    sweep: false,
    ...overrides,
  });
  cleanups.push(() => instance.close());
  return { computers: instance, lines };
}

function envOf(body: ContainerBody): Record<string, string> {
  return Object.fromEntries(
    body.Env.map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]),
  );
}

describe("the Docker computer spec", () => {
  const rendered = renderComputer(settings, {
    computer: "moss-ada",
    owner: "ada@northwind.example.com",
    secrets: { POLEN_IDENTITY_KEY: "secret-one", POLEN_MASTER_KEY: "secret-two" },
  });

  it("keeps the workbench contract of the chart", () => {
    const workbench = rendered.workbench.body;
    expect(rendered.workbench.name).toBe("moss-ada-workbench");
    expect(workbench.Image).toBe(settings.workbenchImage);
    expect(workbench.User).toBe("0:0");
    expect(workbench.HostConfig.Privileged).toBe(false);
    expect(workbench.HostConfig.ReadonlyRootfs).toBe(true);
    expect(workbench.HostConfig.CapDrop).toEqual(["ALL"]);
    expect(workbench.HostConfig.CapAdd).toEqual(["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"]);
    expect(workbench.HostConfig.SecurityOpt).toEqual(["no-new-privileges:true"]);
    expect(workbench.HostConfig.NetworkMode).toBe("container:moss-ada");
    expect(envOf(workbench)).toEqual({
      POLEN_AGENT_UID: "1000",
      POLEN_AGENT_GID: "1000",
      POLEN_SOCKET_GID: "2000",
      POLEN_WORKBENCH_SOCKET: "/run/polen-workbench/workbench.sock",
    });
    expect(workbench.HostConfig.Mounts).toEqual([
      { Type: "volume", Source: "moss-ada-work", Target: "/work" },
      { Type: "volume", Source: "moss-ada-run", Target: "/run/polen-workbench" },
      { Type: "volume", Source: "moss-ada-identity", Target: "/var/run/polen/identity", ReadOnly: true },
      { Type: "volume", Target: "/tmp" },
    ]);
  });

  it("runs the engine as uid 1000 in the socket group, with no capability", () => {
    const engine = rendered.engine.body;
    expect(rendered.engine.name).toBe("moss-ada");
    expect(engine.User).toBe("1000:2000");
    expect(engine.HostConfig.GroupAdd).toEqual(["1000"]);
    expect(engine.HostConfig.Privileged).toBe(false);
    expect(engine.HostConfig.ReadonlyRootfs).toBe(true);
    expect(engine.HostConfig.CapDrop).toEqual(["ALL"]);
    expect(engine.HostConfig.CapAdd).toBeUndefined();
    expect(engine.HostConfig.NetworkMode).toBe("moss-computers");
    expect(engine.NetworkingConfig).toEqual({ EndpointsConfig: { "moss-computers": { Aliases: ["moss-ada"] } } });
    expect(engine.HostConfig.Mounts.map((mount) => mount.Target)).toEqual([
      "/home/moss",
      "/run/polen-workbench",
      "/var/run/polen/identity",
      "/tmp",
    ]);
    expect(envOf(engine)).toMatchObject({
      POLEN_COMPUTER: "moss-ada",
      POLEN_OWNER: "ada@northwind.example.com",
      POLEN_PORT: "4310",
      POLEN_GATEWAY_URL: "http://gateway:8080",
      POLEN_ORG_URL: "http://org:8091",
      POLEN_IDENTITY_KEY: "secret-one",
      POLEN_WORKLOAD_IDENTITY_DIR: "/var/run/polen/identity",
      POLEN_WORKBENCH_SOCKET: "/run/polen-workbench/workbench.sock",
    });
    expect(envOf(engine).POLEN_DRIVE_URL).toBeUndefined();
  });

  it("shares the socket folder through a small in-memory volume", () => {
    expect(rendered.volumes.scratch).toEqual([
      expect.objectContaining({
        Name: "moss-ada-run",
        Driver: "local",
        DriverOpts: { type: "tmpfs", device: "tmpfs", o: "size=1m,nosuid,nodev,noexec" },
      }),
      expect.objectContaining({
        Name: "moss-ada-identity",
        Driver: "local",
        DriverOpts: {
          type: "tmpfs",
          device: "tmpfs",
          o: "size=1m,uid=1000,gid=1000,mode=0700,nosuid,nodev,noexec",
        },
      }),
    ]);
    expect(rendered.volumes.persistent.map((volume) => volume.Name)).toEqual(["moss-ada-home", "moss-ada-work"]);
  });

  it("leaves the identity folder out when there is no org", () => {
    const alone = renderComputer({ ...settings, orgUrl: null }, input());
    expect(alone.volumes.scratch.map((volume) => volume.Name)).toEqual(["moss-ada-run"]);
    expect(alone.engine.body.HostConfig.Mounts.map((mount) => mount.Target)).not.toContain("/var/run/polen/identity");
    expect(alone.workbench.body.HostConfig.Mounts.map((mount) => mount.Target)).not.toContain(
      "/var/run/polen/identity",
    );
    expect(envOf(alone.engine.body).POLEN_WORKLOAD_IDENTITY_DIR).toBeUndefined();
  });

  it("swaps only the workbench image for an agent image", () => {
    const shaped = renderComputer(settings, { ...input(), workbenchImage: "registry.example.com/agent-tools:2" });
    expect(shaped.workbench.body.Image).toBe("registry.example.com/agent-tools:2");
    expect(shaped.engine.body.Image).toBe(settings.computerImage);
    expect(shaped.hash).not.toBe(renderComputer(settings, input()).hash);
  });

  it("keeps secrets out of the version hash", () => {
    const other = renderComputer(settings, {
      computer: "moss-ada",
      owner: "ada@northwind.example.com",
      secrets: { POLEN_IDENTITY_KEY: "another", POLEN_MASTER_KEY: "another" },
    });
    expect(other.hash).toBe(rendered.hash);
    expect(rendered.engine.body.Labels["moss/spec"]).toBe(rendered.hash);
    expect(rendered.engine.body.Labels["polen.dev/spec"]).toBe(rendered.hash);
    const newer = renderComputer(
      { ...settings, computerImage: "registry.example.com/moss-computer:1.0.1" },
      { computer: "moss-ada", owner: "ada@northwind.example.com", secrets: {} },
    );
    expect(newer.hash).not.toBe(rendered.hash);
  });

  it("joins no other network unless a profile opens one", () => {
    expect(rendered.networks).toEqual([]);
    expect(renderComputer({ ...settings, defaultProfile: "internet" }, { ...input() }).networks).toEqual([
      "moss-egress",
    ]);
    expect(renderComputer(settings, { ...input(), profile: "vault" }).networks).toEqual(["moss-vault"]);
    expect(renderComputer(settings, { ...input(), profile: "unknown" }).networks).toEqual([]);
  });

  function input() {
    return { computer: "moss-ada", owner: "ada@northwind.example.com", secrets: {} };
  }
});

describe("image references", () => {
  it("splits tags and digests from the repository", () => {
    expect(splitImageReference("registry.example.com:5000/moss/computer:1.2")).toEqual({
      repository: "registry.example.com:5000/moss/computer",
      tag: "1.2",
    });
    expect(splitImageReference("registry.example.com:5000/moss/computer")).toEqual({
      repository: "registry.example.com:5000/moss/computer",
      tag: "latest",
    });
    expect(splitImageReference(`moss@sha256:${"a".repeat(64)}`)).toEqual({
      repository: "moss",
      tag: `sha256:${"a".repeat(64)}`,
    });
  });
});

describe("DockerComputers", () => {
  it("starts a computer with both containers on the closed network", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker);
    expect(await subject.open(ada)).toEqual({ state: "starting", name: adaComputer });
    await subject.settle();
    const engine = docker.containers.get(adaComputer);
    const workbench = docker.containers.get(`${adaComputer}-workbench`);
    expect(engine?.running).toBe(true);
    expect(workbench?.running).toBe(true);
    expect(engine?.networks).toEqual(["moss-computers"]);
    expect([...docker.volumes.keys()].sort()).toEqual(
      [`${adaComputer}-home`, `${adaComputer}-identity`, `${adaComputer}-run`, `${adaComputer}-work`].sort(),
    );
    const opened = await subject.open(ada);
    expect(opened).toEqual({
      state: "ready",
      target: { name: adaComputer, url: new URL(`http://${adaComputer}:4310`) },
    });
    expect(await subject.ownerOf(adaComputer)).toEqual({
      email: "ada@northwind.example.com",
      sub: "1001",
      name: "Ada",
    });
  });

  it("gives the engine its derived keys and a key-store key that survives a new container", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker, { settings: { ...settings, defaultProfile: "internet" } });
    await subject.open(ada);
    await subject.settle();
    const first = envOf(docker.containers.get(adaComputer)?.body as ContainerBody);
    expect(first.POLEN_IDENTITY_KEY).toBe(deriveComputerKey(master, adaComputer).toString("base64"));
    expect(first.POLEN_DRIVE_KEY).toBe(deriveDriveKey(driveMaster, adaComputer).toString("base64"));
    expect(first.POLEN_ORG_KEY).toBe(deriveOrgKey(orgMaster, adaComputer).toString("base64"));
    expect(first.POLEN_MASTER_KEY).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(docker.containers.get(adaComputer)?.networks).toEqual(["moss-computers", "moss-egress"]);
    docker.containers.get(adaComputer)!.running = false;
    expect(await subject.open(ada)).toEqual({ state: "starting", name: adaComputer });
    await subject.settle();
    const second = envOf(docker.containers.get(adaComputer)?.body as ContainerBody);
    expect(second.POLEN_MASTER_KEY).toBe(first.POLEN_MASTER_KEY);
    expect(docker.containers.get(`${adaComputer}-workbench`)?.running).toBe(true);
  });

  it("waits for the engine port before sending anyone to it", async () => {
    const docker = fakeDocker();
    let listening = false;
    const { computers: subject } = computers(docker, { probe: async () => listening });
    await subject.open(ada);
    await subject.settle();
    expect(await subject.open(ada)).toEqual({ state: "starting", name: adaComputer });
    expect(await subject.running(adaComputer)).toBeNull();
    listening = true;
    expect((await subject.open(ada)).state).toBe("ready");
    expect(await subject.running(adaComputer)).toEqual({
      name: adaComputer,
      url: new URL(`http://${adaComputer}:4310`),
    });
  });

  it("refuses to start computers on a network with a route out", async () => {
    const docker = fakeDocker({ internal: false });
    const { computers: subject, lines } = computers(docker);
    await subject.open(ada);
    await subject.settle();
    expect(docker.containers.size).toBe(0);
    expect(lines.join("\n")).toContain("network_not_internal");
    expect(await subject.open(ada)).toEqual({ state: "failed", name: adaComputer });
  });

  it("refuses a profile whose network does not exist, and ignores the profiles it does not use", async () => {
    const docker = fakeDocker();
    docker.networks.delete("moss-vault");
    const opened = computers(docker, { settings: { ...settings, defaultProfile: "vault" } });
    await opened.computers.open(ada);
    await opened.computers.settle();
    expect(docker.containers.size).toBe(0);
    expect(opened.lines.join("\n")).toContain("network_missing");
    const closed = computers(docker).computers;
    await closed.open(ada);
    await closed.settle();
    expect(docker.containers.get(adaComputer)?.running).toBe(true);
  });

  it("pulls an image the machine does not have yet", async () => {
    const docker = fakeDocker({ images: [settings.workbenchImage] });
    const { computers: subject } = computers(docker);
    await subject.open(ada);
    await subject.settle();
    expect(docker.calls).toContain("POST /images/create");
    expect(docker.containers.get(adaComputer)?.running).toBe(true);
  });

  it("does not start a blocked person's computer", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker, { blocked: async () => true });
    expect(await subject.open(ada)).toEqual({ state: "failed", name: adaComputer });
    expect(docker.containers.size).toBe(0);
  });

  it("stops idle computers and keeps their disks", async () => {
    const docker = fakeDocker();
    let now = Date.parse("2026-12-14T12:00:00Z");
    const { computers: subject } = computers(docker, { now: () => now });
    await subject.open(ada);
    await subject.settle();
    now += 10 * 60_000;
    await subject.sweep();
    expect(docker.containers.get(adaComputer)?.running).toBe(true);
    now += 31 * 60_000;
    await subject.sweep();
    expect(docker.containers.size).toBe(0);
    expect([...docker.volumes.keys()].sort()).toEqual([`${adaComputer}-home`, `${adaComputer}-work`].sort());
    expect(await subject.running(adaComputer)).toBeNull();
    const [listing] = await subject.list();
    expect(listing?.lastActiveAt).toBe("2026-12-14T12:00:00.000Z");
  });

  it("wakes a sleeping computer shortly before its next task", async () => {
    const docker = fakeDocker();
    let now = Date.parse("2026-12-14T12:00:00Z");
    const { computers: subject } = computers(docker, { now: () => now });
    await subject.open(ada);
    await subject.settle();
    now += 40 * 60_000;
    subject.report(adaComputer, { busy: false, nextRunAt: new Date(now + 60 * 60_000).toISOString() });
    await subject.sweep();
    expect(docker.containers.size).toBe(0);
    now += 60 * 60_000 - wakeBeforeTaskMs + 1_000;
    await subject.sweep();
    await subject.settle();
    expect(docker.containers.get(adaComputer)?.running).toBe(true);
  });

  it("stops a running computer once its person is blocked", async () => {
    const docker = fakeDocker();
    let blocked = false;
    const { computers: subject } = computers(docker, { blocked: async () => blocked });
    await subject.open(ada);
    await subject.settle();
    blocked = true;
    await subject.sweep();
    expect(docker.containers.size).toBe(0);
  });

  it("cleans up a computer whose engine stopped on its own", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker);
    await subject.open(ada);
    await subject.settle();
    docker.containers.get(adaComputer)!.running = false;
    await subject.sweep();
    expect(docker.containers.size).toBe(0);
  });

  it("moves a computer to a new version when asked, and on its own once idle", async () => {
    const docker = fakeDocker();
    let now = Date.parse("2026-12-14T12:00:00Z");
    const records = new MemoryComputerRecords();
    const first = computers(docker, { records, now: () => now }).computers;
    await first.open(ada);
    await first.settle();
    expect((await first.version(adaComputer)).outdated).toBe(false);
    const newer = { ...settings, computerImage: "registry.example.com/moss-computer:1.0.1" };
    docker.images.add(newer.computerImage);
    const second = computers(docker, { records, settings: newer, now: () => now }).computers;
    expect(await second.version(adaComputer)).toEqual({ outdated: true, inPlace: false });
    expect(await second.update(adaComputer)).toBe(true);
    await second.settle();
    expect(docker.containers.get(adaComputer)?.body.Image).toBe(newer.computerImage);
    expect((await second.version(adaComputer)).outdated).toBe(false);
    const third = computers(docker, {
      records,
      settings: { ...newer, workbenchImage: newer.computerImage },
      now: () => now,
    }).computers;
    third.touch(adaComputer);
    now += updateWhenIdleMs + 1_000;
    await third.sweep();
    await third.settle();
    expect(docker.containers.get(`${adaComputer}-workbench`)?.body.Image).toBe(newer.computerImage);
  });

  it("labels every container and volume with both the Pólen and the old names", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker);
    await subject.open(ada);
    await subject.settle();
    for (const container of docker.containers.values()) {
      expect(container.body.Labels).toMatchObject({
        "polen.dev/managed-by": "polen-gateway",
        "moss/managed-by": "moss-gateway",
        "polen.dev/computer": adaComputer,
        "moss/computer": adaComputer,
      });
    }
  });

  it("keeps managing containers made before the Pólen names", async () => {
    const docker = fakeDocker();
    let now = Date.parse("2026-12-14T12:00:00Z");
    const records = new MemoryComputerRecords();
    const { computers: subject } = computers(docker, { records, now: () => now });
    await subject.open(ada);
    await subject.settle();
    for (const container of docker.containers.values()) {
      container.body.Labels = Object.fromEntries(
        Object.entries(container.body.Labels).filter(([key]) => !key.startsWith("polen.dev/")),
      );
    }
    expect((await subject.version(adaComputer)).outdated).toBe(false);
    now += 24 * 60 * 60_000;
    await subject.sweep();
    await subject.settle();
    expect(docker.containers.size).toBe(0);
  });

  it("lists every computer it created with its owner", async () => {
    const docker = fakeDocker();
    const { computers: subject } = computers(docker);
    await subject.open(ada);
    await subject.settle();
    expect(await subject.list()).toEqual([
      {
        name: adaComputer,
        owner: { email: "ada@northwind.example.com", sub: "1001", name: "Ada" },
        lastActiveAt: expect.any(String),
      },
    ]);
    expect(await subject.ownerOf("moss-somebody-else")).toBeNull();
  });

  describe("company agents", () => {
    const scout = { sub: "agent:scout", email: "scout@agents.northwind.example.com", name: "Scout" };
    const scoutComputer = computerNameFor(issuer, scout);
    const agentImage = "registry.example.com/agent-tools:2";
    const choices = {
      agentImages: new Map([["tools", agentImage]]),
      networkProfiles: new Set(["internet", "vault"]),
      maxDiskGi: 200,
    };
    const spec = (overrides: Partial<AgentComputerSpec> = {}): AgentComputerSpec => ({
      imageKey: null,
      diskGi: null,
      networkProfile: null,
      ...overrides,
    });

    it("gives an agent the image and network profile it was given, and pulls the image", async () => {
      const docker = fakeDocker();
      const { computers: subject } = computers(docker, { choices });
      await subject.open(scout, spec({ imageKey: "tools", networkProfile: "vault", diskGi: 50 }));
      await subject.settle();
      expect(docker.calls).toContain("POST /images/create");
      expect(docker.containers.get(`${scoutComputer}-workbench`)?.body.Image).toBe(agentImage);
      expect(docker.containers.get(scoutComputer)?.body.Image).toBe(settings.computerImage);
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers", "moss-vault"]);
    });

    it("falls back to the default for keys outside the lists, and never applies a spec to a person", async () => {
      const docker = fakeDocker();
      const { computers: subject } = computers(docker, {
        choices: { ...choices, networkProfiles: new Set(["vault"]) },
      });
      await subject.open(scout, spec({ imageKey: "unknown", networkProfile: "internet" }));
      await subject.open(ada, spec({ imageKey: "tools", networkProfile: "vault" }));
      await subject.settle();
      expect(docker.containers.get(`${scoutComputer}-workbench`)?.body.Image).toBe(settings.workbenchImage);
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers"]);
      expect(docker.containers.get(`${adaComputer}-workbench`)?.body.Image).toBe(settings.workbenchImage);
      expect(docker.containers.get(adaComputer)?.networks).toEqual(["moss-computers"]);
    });

    it("grants and revokes a network at once, and takes a new image once idle", async () => {
      const docker = fakeDocker({ images: [settings.computerImage, settings.workbenchImage, agentImage] });
      let now = Date.parse("2026-12-14T12:00:00Z");
      const { computers: subject } = computers(docker, { choices, now: () => now });
      await subject.open(scout);
      await subject.settle();
      expect((await subject.open(scout)).state).toBe("ready");
      expect((await subject.open(scout, spec({ networkProfile: "internet" }))).state).toBe("ready");
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers", "moss-egress"]);
      expect((await subject.open(scout, spec({ networkProfile: "vault", imageKey: "tools" }))).state).toBe("ready");
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers", "moss-vault"]);
      expect(docker.containers.get(`${scoutComputer}-workbench`)?.body.Image).toBe(settings.workbenchImage);
      expect((await subject.version(scoutComputer)).outdated).toBe(true);
      now += updateWhenIdleMs + 1_000;
      await subject.sweep();
      await subject.settle();
      expect(docker.containers.get(`${scoutComputer}-workbench`)?.body.Image).toBe(agentImage);
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers", "moss-vault"]);
      await subject.open(scout);
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers"]);
      expect((await subject.version(scoutComputer)).outdated).toBe(true);
    });

    it("does not send an agent to its computer while a revoked network is still attached", async () => {
      const docker = fakeDocker();
      const { computers: subject } = computers(docker, { choices });
      await subject.open(scout, spec({ networkProfile: "internet" }));
      await subject.settle();
      expect((await subject.open(scout, spec({ networkProfile: "internet" }))).state).toBe("ready");
      docker.failing.add("POST /networks/moss-egress/disconnect");
      expect(await subject.open(scout)).toEqual({ state: "starting", name: scoutComputer });
      expect(await subject.open(scout)).toEqual({ state: "starting", name: scoutComputer });
      docker.failing.clear();
      expect((await subject.open(scout)).state).toBe("ready");
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers"]);
    });

    it("keeps the newest spec when two opens overlap", async () => {
      const docker = fakeDocker();
      const records = new MemoryComputerRecords();
      const { computers: subject } = computers(docker, { choices, records });
      await subject.open(scout);
      await subject.settle();
      await Promise.all([subject.open(scout), subject.open(scout, spec({ networkProfile: "vault" }))]);
      expect((await records.read(scoutComputer))?.spec).toEqual(spec({ networkProfile: "vault" }));
      expect(docker.containers.get(scoutComputer)?.networks).toEqual(["moss-computers", "moss-vault"]);
    });

    it("wakes an agent for a task with the image it last had", async () => {
      const docker = fakeDocker({ images: [settings.computerImage, settings.workbenchImage, agentImage] });
      let now = Date.parse("2026-12-14T12:00:00Z");
      const records = new MemoryComputerRecords();
      const first = computers(docker, { choices, records, now: () => now }).computers;
      await first.open(scout, spec({ imageKey: "tools" }));
      await first.settle();
      now += 40 * 60_000;
      await first.sweep();
      expect(docker.containers.size).toBe(0);
      const restarted = computers(docker, { choices, records, now: () => now }).computers;
      restarted.report(scoutComputer, { busy: false, nextRunAt: new Date(now + 60_000).toISOString() });
      await restarted.sweep();
      await restarted.settle();
      expect(docker.containers.get(`${scoutComputer}-workbench`)?.body.Image).toBe(agentImage);
      expect((await records.read(scoutComputer))?.spec).toEqual(spec({ imageKey: "tools" }));
    });

    it("brings running computers back to their profile when the settings change", async () => {
      const docker = fakeDocker();
      const records = new MemoryComputerRecords();
      const first = computers(docker, { records, settings: { ...settings, defaultProfile: "internet" } }).computers;
      await first.open(ada);
      await first.settle();
      expect(docker.containers.get(adaComputer)?.networks).toEqual(["moss-computers", "moss-egress"]);
      const closed = computers(docker, { records });
      await closed.computers.sweep();
      expect(docker.containers.get(adaComputer)?.networks).toEqual(["moss-computers"]);
      expect(closed.lines.join("\n")).toContain("follow its profile");
    });
  });
});

describe("files kept by the gateway", () => {
  function folder(): string {
    const path = mkdtempSync(join(tmpdir(), "polen-gateway-"));
    cleanups.push(() => rmSync(path, { recursive: true, force: true }));
    return path;
  }

  it("keeps computer records readable only by the gateway", async () => {
    const root = folder();
    const records = new FileComputerRecords(join(root, "computers"));
    await records.write({
      name: "moss-ada",
      owner: { email: "ada@northwind.example.com", sub: "1001", name: null },
      masterKey: randomBytes(32).toString("base64"),
      lastActiveAt: null,
      nextTaskAt: null,
      spec: null,
    });
    expect((await records.read("moss-ada"))?.owner.sub).toBe("1001");
    expect(await records.read("../moss-ada")).toBeNull();
    expect((await records.list()).map((record) => record.name)).toEqual(["moss-ada"]);
    expect(statSync(join(root, "computers", "moss-ada.json")).mode & 0o777).toBe(0o600);
    expect(statSync(join(root, "computers")).mode & 0o777).toBe(0o700);
  });

  it("keeps person state across restarts and applies concurrent changes in order", async () => {
    const root = folder();
    const store = new FilePersonStore(root);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        store.update("moss-ada", (state) => ({ ...state, windowTickets: [...state.windowTickets, ticket()] })),
      ),
    );
    const reopened = new FilePersonStore(root);
    expect((await reopened.read("moss-ada")).windowTickets).toHaveLength(5);
    expect((await reopened.read("not a name")).blocked).toBe(false);
    await expect(reopened.update("../escape", (state) => state)).rejects.toThrow();
  });

  function ticket() {
    return {
      hash: randomBytes(32).toString("hex"),
      device: `dev_${randomBytes(8).toString("hex")}`,
      expiresAt: "2026-12-14T12:00:00.000Z",
    };
  }
});

describe("the Docker socket transport", () => {
  it("talks HTTP over the Unix socket", async () => {
    const root = mkdtempSync(join(tmpdir(), "polen-docker-"));
    const socketPath = join(root, "docker.sock");
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.writeHead(request.url?.startsWith("/containers/missing") ? 404 : 200, {
        "content-type": "application/json",
      });
      response.end(JSON.stringify({ Name: "moss-computers", Internal: true }));
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const api = new DockerApi({ transport: socketTransport(socketPath) });
    expect(await api.inspectNetwork("moss-computers")).toEqual({ Name: "moss-computers", Internal: true });
    expect(await api.inspectContainer("missing")).toBeNull();
    expect(seen).toEqual(["GET /networks/moss-computers", "GET /containers/missing/json"]);
  });
});
