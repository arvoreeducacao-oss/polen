import { request as httpRequest } from "node:http";
import { z } from "zod";

export type DockerRequest = { method: string; path: string; body?: unknown; timeoutMs?: number };
export type DockerResponse = { status: number; body: unknown };
export type DockerTransport = (request: DockerRequest) => Promise<DockerResponse>;

export class DockerError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`docker_${status}`);
    this.status = status;
  }
}

const defaultTimeoutMs = 15_000;
const pullTimeoutMs = 10 * 60_000;
const maxBodyChars = 5_000_000;

function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function socketTransport(socketPath: string): DockerTransport {
  return (call) =>
    new Promise((resolve, reject) => {
      const body = call.body === undefined ? undefined : JSON.stringify(call.body);
      const outgoing = httpRequest(
        {
          socketPath,
          path: call.path,
          method: call.method,
          headers: {
            host: "docker",
            accept: "application/json",
            ...(body
              ? { "content-type": "application/json", "content-length": Buffer.byteLength(body).toString() }
              : {}),
          },
          timeout: call.timeoutMs ?? defaultTimeoutMs,
        },
        (response) => {
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            if (text.length < maxBodyChars) text += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode ?? 0, body: parseBody(text) }));
          response.on("error", reject);
        },
      );
      outgoing.on("timeout", () => outgoing.destroy(new Error("docker_timeout")));
      outgoing.on("error", reject);
      outgoing.end(body);
    });
}

const Labels = z.record(z.string(), z.string()).nullish();
const AttachedNetworks = z
  .object({ Networks: z.record(z.string(), z.unknown()).nullish() })
  .loose()
  .nullish();

export function attachedNetworks(settings: z.infer<typeof AttachedNetworks>): string[] {
  return Object.keys(settings?.Networks ?? {});
}

export const ContainerState = z
  .object({
    Id: z.string(),
    State: z.object({ Running: z.boolean(), Status: z.string().optional() }).loose(),
    Config: z.object({ Labels }).loose().nullish(),
    NetworkSettings: AttachedNetworks,
  })
  .loose();
export type ContainerState = z.infer<typeof ContainerState>;

export const ContainerSummary = z
  .object({
    Id: z.string(),
    Names: z.array(z.string()).default([]),
    State: z.string().optional(),
    Labels,
    NetworkSettings: AttachedNetworks,
  })
  .loose();
export type ContainerSummary = z.infer<typeof ContainerSummary>;

const NetworkSummary = z.object({ Name: z.string(), Internal: z.boolean().optional() }).loose();
export type NetworkSummary = z.infer<typeof NetworkSummary>;

export type ImageReference = { repository: string; tag: string };

export function splitImageReference(image: string): ImageReference {
  const at = image.indexOf("@");
  if (at > 0) return { repository: image.slice(0, at), tag: image.slice(at + 1) };
  const slash = image.lastIndexOf("/");
  const colon = image.lastIndexOf(":");
  if (colon > slash) return { repository: image.slice(0, colon), tag: image.slice(colon + 1) };
  return { repository: image, tag: "latest" };
}

export class DockerApi {
  private readonly transport: DockerTransport;

  constructor(options: { transport: DockerTransport }) {
    this.transport = options.transport;
  }

  private async call(request: DockerRequest, allowed: number[] = []): Promise<DockerResponse> {
    const response = await this.transport(request);
    if ((response.status >= 200 && response.status < 300) || allowed.includes(response.status)) return response;
    throw new DockerError(response.status);
  }

  async inspectContainer(name: string): Promise<ContainerState | null> {
    const response = await this.call({ method: "GET", path: `/containers/${encodeURIComponent(name)}/json` }, [404]);
    return response.status === 404 ? null : ContainerState.parse(response.body);
  }

  async listContainers(label: string): Promise<ContainerSummary[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: [label] }));
    const response = await this.call({ method: "GET", path: `/containers/json?all=true&filters=${filters}` });
    return z.array(ContainerSummary).parse(response.body);
  }

  async createContainer(name: string, body: unknown): Promise<"created" | "exists"> {
    const response = await this.call(
      { method: "POST", path: `/containers/create?name=${encodeURIComponent(name)}`, body },
      [409],
    );
    return response.status === 409 ? "exists" : "created";
  }

  async startContainer(name: string): Promise<void> {
    await this.call({ method: "POST", path: `/containers/${encodeURIComponent(name)}/start` }, [304]);
  }

  async stopContainer(name: string, graceSeconds: number): Promise<void> {
    await this.call(
      {
        method: "POST",
        path: `/containers/${encodeURIComponent(name)}/stop?t=${graceSeconds}`,
        timeoutMs: (graceSeconds + 15) * 1000,
      },
      [304, 404],
    );
  }

  async removeContainer(name: string): Promise<void> {
    await this.call(
      { method: "DELETE", path: `/containers/${encodeURIComponent(name)}?force=true&v=true` },
      [404, 409],
    );
  }

  async connectNetwork(network: string, container: string, aliases: string[] = []): Promise<void> {
    await this.call({
      method: "POST",
      path: `/networks/${encodeURIComponent(network)}/connect`,
      body: { Container: container, EndpointConfig: aliases.length > 0 ? { Aliases: aliases } : {} },
    });
  }

  async disconnectNetwork(network: string, container: string): Promise<void> {
    await this.call(
      {
        method: "POST",
        path: `/networks/${encodeURIComponent(network)}/disconnect`,
        body: { Container: container, Force: true },
      },
      [404],
    );
  }

  async inspectNetwork(name: string): Promise<NetworkSummary | null> {
    const response = await this.call({ method: "GET", path: `/networks/${encodeURIComponent(name)}` }, [404]);
    return response.status === 404 ? null : NetworkSummary.parse(response.body);
  }

  async createVolume(body: {
    Name: string;
    Labels: Record<string, string>;
    Driver?: string;
    DriverOpts?: Record<string, string>;
  }): Promise<void> {
    await this.call({ method: "POST", path: "/volumes/create", body });
  }

  async removeVolume(name: string): Promise<void> {
    await this.call({ method: "DELETE", path: `/volumes/${encodeURIComponent(name)}` }, [404, 409]);
  }

  async hasImage(image: string): Promise<boolean> {
    const response = await this.call({ method: "GET", path: `/images/${image}/json` }, [404]);
    return response.status !== 404;
  }

  async pullImage(image: string): Promise<void> {
    const { repository, tag } = splitImageReference(image);
    await this.call({
      method: "POST",
      path: `/images/create?fromImage=${encodeURIComponent(repository)}&tag=${encodeURIComponent(tag)}`,
      timeoutMs: pullTimeoutMs,
    });
  }
}
