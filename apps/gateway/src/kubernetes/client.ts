import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import { z } from "zod";

export type KubernetesRequest = {
  method: string;
  path: string;
  body?: unknown;
  patch?: "merge" | "json" | "strategic";
};
export type KubernetesResponse = { status: number; body: unknown };
export type KubernetesTransport = (request: KubernetesRequest) => Promise<KubernetesResponse>;

export class KubernetesError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`kubernetes_${status}`);
    this.status = status;
  }
}

const tokenRefreshMs = 60_000;

const patchTypes = {
  merge: "application/merge-patch+json",
  json: "application/json-patch+json",
  strategic: "application/strategic-merge-patch+json",
} as const;

function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function send(
  url: URL,
  request: KubernetesRequest,
  options: { headers: Record<string, string>; ca?: Buffer },
): Promise<KubernetesResponse> {
  const body = request.body === undefined ? undefined : JSON.stringify(request.body);
  const call = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = call(
      url,
      {
        method: request.method,
        ca: options.ca,
        headers: {
          accept: "application/json",
          ...options.headers,
          ...(body
            ? {
                "content-type": request.patch === undefined ? "application/json" : patchTypes[request.patch],
                "content-length": Buffer.byteLength(body).toString(),
              }
            : {}),
        },
        timeout: 15_000,
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          if (text.length < 5_000_000) text += chunk;
        });
        response.on("end", () => {
          resolve({ status: response.statusCode ?? 0, body: parseBody(text) });
        });
      },
    );
    outgoing.on("timeout", () => outgoing.destroy(new Error("kubernetes_timeout")));
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

export function httpTransport(baseUrl: string): KubernetesTransport {
  return (request) => send(new URL(request.path, baseUrl), request, { headers: {} });
}

export function inClusterTransport(
  options: { serviceAccountDir?: string; env?: NodeJS.ProcessEnv } = {},
): KubernetesTransport {
  const folder = options.serviceAccountDir ?? "/var/run/secrets/kubernetes.io/serviceaccount";
  const env = options.env ?? process.env;
  const host = env.KUBERNETES_SERVICE_HOST;
  const port = env.KUBERNETES_SERVICE_PORT ?? "443";
  if (!host) throw new KubernetesError(0);
  const base = `https://${host.includes(":") ? `[${host}]` : host}:${port}`;
  const ca = readFileSync(join(folder, "ca.crt"));
  let token = { value: "", readAt: 0 };
  const currentToken = () => {
    if (Date.now() - token.readAt > tokenRefreshMs) {
      token = { value: readFileSync(join(folder, "token"), "utf8").trim(), readAt: Date.now() };
    }
    return token.value;
  };
  return (request) =>
    send(new URL(request.path, base), request, { headers: { authorization: `Bearer ${currentToken()}` }, ca });
}

export function inClusterNamespace(serviceAccountDir = "/var/run/secrets/kubernetes.io/serviceaccount"): string {
  return readFileSync(join(serviceAccountDir, "namespace"), "utf8").trim();
}

export const StatefulSet = z
  .object({
    metadata: z
      .object({
        name: z.string(),
        annotations: z.record(z.string(), z.string()).nullish(),
        labels: z.record(z.string(), z.string()).nullish(),
      })
      .loose(),
    spec: z.object({ replicas: z.number().int().nullish() }).loose().nullish(),
    status: z.object({ readyReplicas: z.number().int().nullish() }).loose().nullish(),
  })
  .loose();
export type StatefulSet = z.infer<typeof StatefulSet>;

const StatefulSetList = z.object({ items: z.array(StatefulSet) }).loose();

export const SecretObject = z
  .object({
    metadata: z.object({ name: z.string(), resourceVersion: z.string().optional() }).loose(),
    data: z.record(z.string(), z.string()).nullish(),
  })
  .loose();
export type SecretObject = z.infer<typeof SecretObject>;

export const VolumeClaim = z
  .object({
    metadata: z.object({ name: z.string() }).loose(),
    spec: z
      .object({
        resources: z
          .object({ requests: z.object({ storage: z.string().optional() }).loose().optional() })
          .loose()
          .optional(),
      })
      .loose()
      .optional(),
  })
  .loose();
export type VolumeClaim = z.infer<typeof VolumeClaim>;

export const Pod = z
  .object({
    metadata: z.object({ name: z.string(), annotations: z.record(z.string(), z.string()).nullish() }).loose(),
    spec: z
      .object({ containers: z.array(z.object({ name: z.string(), image: z.string().optional() }).loose()) })
      .loose()
      .nullish(),
  })
  .loose();
export type Pod = z.infer<typeof Pod>;

export const ServiceObject = z
  .object({
    metadata: z.object({ name: z.string() }).loose(),
    spec: z
      .object({
        publishNotReadyAddresses: z.boolean().optional(),
        ports: z.array(z.object({ name: z.string().optional(), port: z.number().int() }).loose()).optional(),
      })
      .loose()
      .nullish(),
  })
  .loose();
export type ServiceObject = z.infer<typeof ServiceObject>;

export class KubernetesApi {
  readonly namespace: string;
  private readonly transport: KubernetesTransport;

  constructor(options: { transport: KubernetesTransport; namespace: string }) {
    this.transport = options.transport;
    this.namespace = options.namespace;
  }

  private apps(path = ""): string {
    return `/apis/apps/v1/namespaces/${encodeURIComponent(this.namespace)}/statefulsets${path}`;
  }

  private core(kind: "services" | "secrets" | "persistentvolumeclaims" | "pods", path = ""): string {
    return `/api/v1/namespaces/${encodeURIComponent(this.namespace)}/${kind}${path}`;
  }

  private async call(request: KubernetesRequest, allowed: number[] = []): Promise<KubernetesResponse> {
    const response = await this.transport(request);
    if ((response.status >= 200 && response.status < 300) || allowed.includes(response.status)) return response;
    throw new KubernetesError(response.status);
  }

  async getStatefulSet(name: string): Promise<StatefulSet | null> {
    const response = await this.call({ method: "GET", path: this.apps(`/${encodeURIComponent(name)}`) }, [404]);
    return response.status === 404 ? null : StatefulSet.parse(response.body);
  }

  async listStatefulSets(labelSelector: string): Promise<StatefulSet[]> {
    const response = await this.call({
      method: "GET",
      path: this.apps(`?labelSelector=${encodeURIComponent(labelSelector)}`),
    });
    return StatefulSetList.parse(response.body).items;
  }

  async createStatefulSet(body: unknown): Promise<"created" | "exists"> {
    const response = await this.call({ method: "POST", path: this.apps(), body }, [409]);
    return response.status === 409 ? "exists" : "created";
  }

  async scaleStatefulSet(name: string, replicas: number): Promise<void> {
    await this.call({
      method: "PATCH",
      path: this.apps(`/${encodeURIComponent(name)}/scale`),
      body: { spec: { replicas } },
      patch: "merge",
    });
  }

  async annotateStatefulSet(name: string, annotations: Record<string, string | null>): Promise<void> {
    await this.call({
      method: "PATCH",
      path: this.apps(`/${encodeURIComponent(name)}`),
      body: { metadata: { annotations } },
      patch: "merge",
    });
  }

  async replaceStatefulSetTemplate(
    name: string,
    template: unknown,
    annotations: Record<string, string>,
  ): Promise<void> {
    const escape = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");
    await this.call({
      method: "PATCH",
      path: this.apps(`/${encodeURIComponent(name)}`),
      body: [
        { op: "replace", path: "/spec/template", value: template },
        ...Object.entries(annotations).map(([key, value]) => ({
          op: "add",
          path: `/metadata/annotations/${escape(key)}`,
          value,
        })),
      ],
      patch: "json",
    });
  }

  async getVolumeClaim(name: string): Promise<VolumeClaim | null> {
    const response = await this.call(
      { method: "GET", path: this.core("persistentvolumeclaims", `/${encodeURIComponent(name)}`) },
      [404],
    );
    return response.status === 404 ? null : VolumeClaim.parse(response.body);
  }

  async labelPod(name: string, labels: Record<string, string | null>): Promise<void> {
    await this.call(
      {
        method: "PATCH",
        path: this.core("pods", `/${encodeURIComponent(name)}`),
        body: { metadata: { labels } },
        patch: "merge",
      },
      [404],
    );
  }

  async getPod(name: string): Promise<Pod | null> {
    const response = await this.call({ method: "GET", path: this.core("pods", `/${encodeURIComponent(name)}`) }, [404]);
    return response.status === 404 ? null : Pod.parse(response.body);
  }

  async setPodImage(
    name: string,
    container: string,
    image: string,
    annotations: Record<string, string>,
  ): Promise<void> {
    await this.call(
      {
        method: "PATCH",
        path: this.core("pods", `/${encodeURIComponent(name)}`),
        body: { metadata: { annotations }, spec: { containers: [{ name: container, image }] } },
        patch: "strategic",
      },
      [404],
    );
  }

  async getService(name: string): Promise<ServiceObject | null> {
    const response = await this.call(
      { method: "GET", path: this.core("services", `/${encodeURIComponent(name)}`) },
      [404],
    );
    return response.status === 404 ? null : ServiceObject.parse(response.body);
  }

  async patchService(name: string, spec: Record<string, unknown>): Promise<void> {
    await this.call({
      method: "PATCH",
      path: this.core("services", `/${encodeURIComponent(name)}`),
      body: { spec },
      patch: "merge",
    });
  }

  async resizeVolumeClaim(name: string, storage: string): Promise<void> {
    await this.call({
      method: "PATCH",
      path: this.core("persistentvolumeclaims", `/${encodeURIComponent(name)}`),
      body: { spec: { resources: { requests: { storage } } } },
      patch: "merge",
    });
  }

  async exists(kind: "services" | "secrets", name: string): Promise<boolean> {
    const response = await this.call({ method: "GET", path: this.core(kind, `/${encodeURIComponent(name)}`) }, [404]);
    return response.status !== 404;
  }

  async getSecret(name: string): Promise<SecretObject | null> {
    const response = await this.call(
      { method: "GET", path: this.core("secrets", `/${encodeURIComponent(name)}`) },
      [404],
    );
    return response.status === 404 ? null : SecretObject.parse(response.body);
  }

  async replaceSecret(name: string, body: unknown): Promise<"replaced" | "conflict"> {
    const response = await this.call(
      { method: "PUT", path: this.core("secrets", `/${encodeURIComponent(name)}`), body },
      [409],
    );
    return response.status === 409 ? "conflict" : "replaced";
  }

  async create(kind: "services" | "secrets", body: unknown): Promise<"created" | "exists"> {
    const response = await this.call({ method: "POST", path: this.core(kind), body }, [409]);
    return response.status === 409 ? "exists" : "created";
  }
}
