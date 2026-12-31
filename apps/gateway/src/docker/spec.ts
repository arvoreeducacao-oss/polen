import { createHash } from "node:crypto";
import { workbenchRunDirectory, workbenchSocketPath, workloadIdentityDirectory } from "@polen/shared";

export type LabelKey = { current: string; legacy: string };

function labelKey(name: string): LabelKey {
  return { current: `polen.dev/${name}`, legacy: `moss/${name}` };
}

export const managedByLabel = labelKey("managed-by");
export const computerLabel = labelKey("computer");
export const roleLabel = labelKey("role");
export const specLabel = labelKey("spec");
export const managedByValue = "polen-gateway";
export const legacyManagedByValue = "moss-gateway";

export function readLabel(labels: Record<string, string> | null | undefined, key: LabelKey): string | undefined {
  return labels?.[key.current] ?? labels?.[key.legacy];
}

export function labelValues(key: LabelKey, value: string): Record<string, string> {
  return { [key.current]: value, [key.legacy]: value };
}

export const engineUser = { uid: 1000, gid: 1000 };
export const agentUser = { uid: 1000, gid: 1000 };
export const socketGroup = 2000;

export const workbenchCapabilities = ["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"];

export const imagePattern =
  /^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?\/)?[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;

export const networkNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export type DockerComputerSettings = {
  computerImage: string;
  workbenchImage: string;
  port: number;
  publicOrigin: string;
  gatewayUrl: string;
  driveUrl: string | null;
  roomsUrl?: string | null;
  orgUrl: string | null;
  githubClientId: string | null;
  internalHosts: string | null;
  network: string;
  profiles: Record<string, string[]>;
  defaultProfile: string | null;
  engineMemoryBytes: number;
  workbenchMemoryBytes: number;
  workbenchPids: number;
};

export type ComputerInput = {
  computer: string;
  owner: string;
  secrets: Record<string, string>;
  profile?: string | null;
  workbenchImage?: string;
};

type Mount = { Type: "volume"; Source?: string; Target: string; ReadOnly?: boolean };

export type ContainerBody = {
  Image: string;
  Hostname?: string;
  User: string;
  Env: string[];
  Labels: Record<string, string>;
  ExposedPorts?: Record<string, Record<string, never>>;
  HostConfig: {
    Mounts: Mount[];
    ReadonlyRootfs: true;
    Privileged: false;
    CapDrop: string[];
    CapAdd?: string[];
    SecurityOpt: string[];
    GroupAdd?: string[];
    Memory: number;
    PidsLimit?: number;
    NetworkMode: string;
    RestartPolicy: { Name: string; MaximumRetryCount?: number };
  };
  NetworkingConfig?: { EndpointsConfig: Record<string, { Aliases: string[] }> };
};

export type VolumeBody = {
  Name: string;
  Labels: Record<string, string>;
  Driver?: string;
  DriverOpts?: Record<string, string>;
};

export type RenderedComputer = {
  engine: { name: string; body: ContainerBody };
  workbench: { name: string; body: ContainerBody };
  volumes: { persistent: VolumeBody[]; scratch: VolumeBody[] };
  networks: string[];
  hash: string;
};

export function engineContainerName(computer: string): string {
  return computer;
}

export function workbenchContainerName(computer: string): string {
  return `${computer}-workbench`;
}

export function volumeNames(computer: string): { home: string; work: string; run: string; identity: string } {
  return {
    home: `${computer}-home`,
    work: `${computer}-work`,
    run: `${computer}-run`,
    identity: `${computer}-identity`,
  };
}

export function scratchVolumeNames(computer: string): string[] {
  const volumes = volumeNames(computer);
  return [volumes.run, volumes.identity];
}

export function networksFor(settings: DockerComputerSettings, profile: string | null | undefined): string[] {
  const chosen = profile ?? settings.defaultProfile;
  if (!chosen) return [];
  return settings.profiles[chosen] ?? [];
}

function labelsFor(computer: string, role: string): Record<string, string> {
  return {
    [managedByLabel.current]: managedByValue,
    [managedByLabel.legacy]: legacyManagedByValue,
    ...labelValues(computerLabel, computer),
    ...labelValues(roleLabel, role),
  };
}

function env(values: Record<string, string | null>): string[] {
  return Object.entries(values)
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([key, value]) => `${key}=${value}`);
}

export function renderComputer(settings: DockerComputerSettings, input: ComputerInput): RenderedComputer {
  const { computer } = input;
  const volumes = volumeNames(computer);
  const engineName = engineContainerName(computer);
  const networks = networksFor(settings, input.profile);
  const identity = settings.orgUrl !== null;
  const publicEnv = env({
    POLEN_COMPUTER: computer,
    POLEN_OWNER: input.owner,
    POLEN_PUBLIC_ORIGIN: settings.publicOrigin,
    POLEN_PORT: String(settings.port),
    POLEN_GATEWAY_URL: settings.gatewayUrl,
    POLEN_DRIVE_URL: settings.driveUrl,
    POLEN_DRIVE_ROOMS_URL: settings.roomsUrl ?? null,
    POLEN_ORG_URL: settings.orgUrl,
    POLEN_GITHUB_CLIENT_ID: settings.githubClientId,
    POLEN_INTERNAL_HOSTS: settings.internalHosts,
    POLEN_WORKLOAD_IDENTITY_DIR: identity ? workloadIdentityDirectory : null,
    POLEN_WORKBENCH_SOCKET: workbenchSocketPath,
  });
  const engine: ContainerBody = {
    Image: settings.computerImage,
    Hostname: computer,
    User: `${engineUser.uid}:${socketGroup}`,
    Env: publicEnv,
    Labels: labelsFor(computer, "engine"),
    ExposedPorts: { [`${settings.port}/tcp`]: {} },
    HostConfig: {
      Mounts: [
        { Type: "volume", Source: volumes.home, Target: "/home/moss" },
        { Type: "volume", Source: volumes.run, Target: workbenchRunDirectory },
        ...(identity ? [{ Type: "volume" as const, Source: volumes.identity, Target: workloadIdentityDirectory }] : []),
        { Type: "volume", Target: "/tmp" },
      ],
      ReadonlyRootfs: true,
      Privileged: false,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      GroupAdd: [String(engineUser.gid)],
      Memory: settings.engineMemoryBytes,
      NetworkMode: settings.network,
      RestartPolicy: { Name: "no" },
    },
    NetworkingConfig: { EndpointsConfig: { [settings.network]: { Aliases: [computer] } } },
  };
  const workbench: ContainerBody = {
    Image: input.workbenchImage ?? settings.workbenchImage,
    User: "0:0",
    Env: env({
      POLEN_AGENT_UID: String(agentUser.uid),
      POLEN_AGENT_GID: String(agentUser.gid),
      POLEN_SOCKET_GID: String(socketGroup),
      POLEN_WORKBENCH_SOCKET: workbenchSocketPath,
    }),
    Labels: labelsFor(computer, "workbench"),
    HostConfig: {
      Mounts: [
        { Type: "volume", Source: volumes.work, Target: "/work" },
        { Type: "volume", Source: volumes.run, Target: workbenchRunDirectory },
        ...(identity
          ? [
              {
                Type: "volume" as const,
                Source: volumes.identity,
                Target: workloadIdentityDirectory,
                ReadOnly: true,
              },
            ]
          : []),
        { Type: "volume", Target: "/tmp" },
      ],
      ReadonlyRootfs: true,
      Privileged: false,
      CapDrop: ["ALL"],
      CapAdd: workbenchCapabilities,
      SecurityOpt: ["no-new-privileges:true"],
      Memory: settings.workbenchMemoryBytes,
      PidsLimit: settings.workbenchPids,
      NetworkMode: `container:${engineName}`,
      RestartPolicy: { Name: "on-failure", MaximumRetryCount: 5 },
    },
  };
  const persistent: VolumeBody[] = [
    { Name: volumes.home, Labels: labelsFor(computer, "home") },
    { Name: volumes.work, Labels: labelsFor(computer, "work") },
  ];
  const scratch: VolumeBody[] = [
    {
      Name: volumes.run,
      Labels: labelsFor(computer, "run"),
      Driver: "local",
      DriverOpts: { type: "tmpfs", device: "tmpfs", o: "size=1m,nosuid,nodev,noexec" },
    },
    ...(identity
      ? [
          {
            Name: volumes.identity,
            Labels: labelsFor(computer, "identity"),
            Driver: "local",
            DriverOpts: {
              type: "tmpfs",
              device: "tmpfs",
              o: `size=1m,uid=${engineUser.uid},gid=${engineUser.gid},mode=0700,nosuid,nodev,noexec`,
            },
          },
        ]
      : []),
  ];
  const hash = createHash("sha256")
    .update(JSON.stringify({ engine, workbench, persistent, scratch }))
    .digest("hex")
    .slice(0, 32);
  const withSpec = (body: ContainerBody): ContainerBody => ({
    ...body,
    Labels: { ...body.Labels, ...labelValues(specLabel, hash) },
  });
  return {
    engine: {
      name: engineName,
      body: { ...withSpec(engine), Env: [...publicEnv, ...env(input.secrets)] },
    },
    workbench: { name: workbenchContainerName(computer), body: withSpec(workbench) },
    volumes: { persistent, scratch },
    networks,
    hash,
  };
}
