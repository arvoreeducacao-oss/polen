import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAllDocuments } from "yaml";
import { parseComputerTemplate, renderComputer, slotPortsOf } from "./template.ts";

const chart = fileURLToPath(new URL("../../../../deploy/helm/polen", import.meta.url));

function helmAvailable(): boolean {
  try {
    execFileSync("helm", ["version", "--short"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

type Container = {
  name: string;
  securityContext?: {
    runAsUser?: number;
    runAsGroup?: number;
    runAsNonRoot?: boolean;
    allowPrivilegeEscalation?: boolean;
    readOnlyRootFilesystem?: boolean;
    capabilities?: { drop?: string[]; add?: string[] };
  };
  envFrom?: { secretRef?: { name: string } }[];
  env?: { name: string; value?: string }[];
  volumeMounts: { name: string; mountPath: string; readOnly?: boolean }[];
};

function renderChart(extra: string[] = []): Record<string, unknown>[] {
  const output = execFileSync(
    "helm",
    ["template", "polen", chart, "--namespace", "polen", "-f", `${chart}/values.example.yaml`, ...extra],
    { encoding: "utf8" },
  );
  return parseAllDocuments(output)
    .map((document) => document.toJS() as Record<string, unknown> | null)
    .filter((value): value is Record<string, unknown> => value !== null);
}

describe.skipIf(!helmAvailable())("Helm chart", () => {
  const objects = renderChart();
  const configMap = objects.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
  const template = parseComputerTemplate(configMap.data["computer.yaml"] ?? "");
  const rendered = renderComputer(template, { computer: "moss-ada", owner: "ada@northwind.example.com" });
  const output = process.env.POLEN_RENDERED_COMPUTER;
  if (output)
    writeFileSync(output, `${JSON.stringify(rendered.statefulSet)}\n---\n${JSON.stringify(rendered.service)}\n`);
  const pod = (rendered.statefulSet.spec as { template: { spec: { containers: Container[] } } }).template.spec;
  const container = (name: string) => pod.containers.find((item) => item.name === name) as Container;

  it("ships a computer template the gateway accepts", () => {
    expect(rendered.statefulSet.metadata).toMatchObject({ name: "moss-ada" });
    expect(container("engine").env).toEqual(
      expect.arrayContaining([
        { name: "POLEN_COMPUTER", value: "moss-ada" },
        { name: "POLEN_OWNER", value: "ada@northwind.example.com" },
        { name: "POLEN_PUBLIC_ORIGIN", value: "https://polen.northwind.example.com" },
        { name: "POLEN_GATEWAY_URL", value: "http://polen-gateway.polen.svc:80" },
        { name: "POLEN_DRIVE_URL", value: "http://polen-drive.polen.svc:8090" },
        { name: "POLEN_ORG_URL", value: "http://polen-org.polen.svc:8091" },
      ]),
    );
  });

  it("names the labels after the release and passes the computer prefix to the gateway only when set", () => {
    const envOf = (objects: Record<string, unknown>[]) => {
      const gateway = objects.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name.endsWith("-gateway"),
      ) as { spec: { template: { spec: { containers: Container[] } } } };
      return gateway.spec.template.spec.containers[0]?.env ?? [];
    };
    expect(envOf(objects).map((variable) => variable.name)).not.toContain("POLEN_KUBERNETES_COMPUTER_PREFIX");
    const output = execFileSync(
      "helm",
      [
        "template",
        "northwind",
        chart,
        "--namespace",
        "northwind",
        "-f",
        `${chart}/values.example.yaml`,
        "--set",
        "computers.namePrefix=northwind-",
      ],
      { encoding: "utf8" },
    );
    const renamed = parseAllDocuments(output)
      .map((document) => document.toJS() as Record<string, unknown> | null)
      .filter((value): value is Record<string, unknown> => value !== null);
    expect(envOf(renamed)).toContainEqual({ name: "POLEN_KUBERNETES_COMPUTER_PREFIX", value: "northwind-" });
    const nameLabels = renamed
      .map((object) => (object.metadata as { labels?: Record<string, string> }).labels?.["app.kubernetes.io/name"])
      .filter((label): label is string => label !== undefined);
    expect(nameLabels.length).toBeGreaterThan(0);
    expect(nameLabels.every((label) => label.startsWith("northwind-"))).toBe(true);
    const map = renamed.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
    expect(map.data["computer.yaml"]).toContain("app.kubernetes.io/name: northwind-computer");
    expect(output).not.toMatch(/app\.kubernetes\.io\/(name|part-of): polen/);
  });

  it("gives only the engine the GitHub client id, and only when one is set", () => {
    const names = (item: Container) => (item.env ?? []).map((variable) => variable.name);
    expect(names(container("engine"))).not.toContain("POLEN_GITHUB_CLIENT_ID");
    const withGitHub = renderChart(["--set", "computers.github.clientId=Iv1.northwind"]);
    const map = withGitHub.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
    const computer = renderComputer(parseComputerTemplate(map.data["computer.yaml"] ?? ""), {
      computer: "moss-ada",
      owner: "ada@northwind.example.com",
    });
    const containers = (computer.statefulSet.spec as { template: { spec: { containers: Container[] } } }).template.spec
      .containers;
    const engine = containers.find((item) => item.name === "engine") as Container;
    const workbench = containers.find((item) => item.name === "workbench") as Container;
    expect(engine.env).toContainEqual({ name: "POLEN_GITHUB_CLIENT_ID", value: "Iv1.northwind" });
    expect(names(workbench)).not.toContain("POLEN_GITHUB_CLIENT_ID");
  });

  it("routes the listed company apps inside the cluster, with one egress rule each on their port", () => {
    type Rule = {
      to?: {
        namespaceSelector?: { matchLabels?: Record<string, string> };
        podSelector?: { matchLabels?: Record<string, string> };
      }[];
      ports?: { protocol: string; port: number }[];
    };
    const computersPolicy = (rendered: Record<string, unknown>[]) =>
      (
        rendered.find(
          (object) =>
            object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-gateway-computers",
        ) as { spec: { egress?: Rule[] } }
      ).spec.egress ?? [];
    const engineEnv = (rendered: Record<string, unknown>[]) => {
      const map = rendered.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
      const computer = renderComputer(parseComputerTemplate(map.data["computer.yaml"] ?? ""), {
        computer: "moss-ada",
        owner: "ada@northwind.example.com",
      });
      const containers = (computer.statefulSet.spec as { template: { spec: { containers: Container[] } } }).template
        .spec.containers;
      return (containers.find((item) => item.name === "engine") as Container).env ?? [];
    };
    expect(engineEnv(objects).map((variable) => variable.name)).not.toContain("POLEN_INTERNAL_HOSTS");
    const internalRules = (egress: Rule[]) =>
      egress.filter((rule) =>
        rule.to?.some((peer) => peer.namespaceSelector?.matchLabels?.["kubernetes.io/metadata.name"] === "wiki"),
      );
    expect(internalRules(computersPolicy(objects))).toEqual([]);

    const withWiki = renderChart([
      "--set-json",
      'computers.internalHosts=[{"host":"wiki.northwind.example.com","service":"wiki-web","namespace":"wiki","port":3000,"podLabels":{"app":"wiki-web"}}]',
    ]);
    expect(engineEnv(withWiki)).toContainEqual({
      name: "POLEN_INTERNAL_HOSTS",
      value: "wiki.northwind.example.com=http://wiki-web.wiki.svc:3000",
    });
    expect(internalRules(computersPolicy(withWiki))).toEqual([
      {
        to: [
          {
            namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "wiki" } },
            podSelector: { matchLabels: { app: "wiki-web" } },
          },
        ],
        ports: [{ protocol: "TCP", port: 3000 }],
      },
    ]);
    expect(() =>
      renderChart([
        "--set-json",
        'computers.internalHosts=[{"host":"wiki.northwind.example.com","service":"wiki-web","namespace":"wiki","port":3000}]',
      ]),
    ).toThrow();
  });

  it("keeps the CLI logins and the agent's commands on different disks", () => {
    const engineMounts = container("engine").volumeMounts.map((mount) => mount.name);
    const workbenchMounts = container("workbench").volumeMounts.map((mount) => mount.name);
    expect(engineMounts).toContain("home");
    expect(engineMounts).not.toContain("work");
    expect(workbenchMounts).toContain("work");
    expect(workbenchMounts).not.toContain("home");
    expect(container("engine").envFrom).toEqual([{ secretRef: { name: "moss-ada-keys" } }]);
    expect(container("workbench").envFrom).toBeUndefined();
    expect(
      container("workbench")
        .env?.map((variable) => variable.name)
        .sort(),
    ).toEqual(["POLEN_AGENT_GID", "POLEN_AGENT_UID", "POLEN_SOCKET_GID", "POLEN_WORKBENCH_SOCKET"]);
  });

  it("shares the workbench socket through one memory volume mounted at the same path in both containers", () => {
    for (const name of ["engine", "workbench"]) {
      expect(container(name).volumeMounts).toContainEqual({ name: "run", mountPath: "/run/polen-workbench" });
      expect(container(name).env).toContainEqual({
        name: "POLEN_WORKBENCH_SOCKET",
        value: "/run/polen-workbench/workbench.sock",
      });
    }
  });

  it("keeps the home disk where the persisted data already is", () => {
    expect(container("engine").volumeMounts).toContainEqual({ name: "home", mountPath: "/home/moss" });
  });

  it("points the gateway at the template and the options it mounts", () => {
    const gateway = objects.find(
      (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
    ) as { spec: { template: { spec: { containers: Container[] } } } };
    const main = gateway.spec.template.spec.containers[0] as Container;
    expect(main.env).toContainEqual({ name: "POLEN_COMPUTER_TEMPLATE", value: "/etc/polen/computer.yaml" });
    expect(main.env).toContainEqual({ name: "POLEN_COMPUTER_OPTIONS", value: "/etc/polen/computer-options.json" });
    expect(main.volumeMounts).toContainEqual({ name: "computer-template", mountPath: "/etc/polen", readOnly: true });
  });

  it("leaves the pod selector and the service selector to the gateway", () => {
    expect(configMap.data["computer.yaml"]).not.toMatch(/selector:/);
  });

  it("keeps the agent's identity tokens in memory, written by the engine and only read by the commands", () => {
    const volumes = (
      rendered.statefulSet.spec as {
        template: { spec: { volumes: { name: string; emptyDir?: { medium?: string; sizeLimit?: string } }[] } };
      }
    ).template.spec.volumes;
    expect(volumes.find((volume) => volume.name === "identity")?.emptyDir).toEqual({
      medium: "Memory",
      sizeLimit: "1Mi",
    });
    const mountOf = (name: string) => container(name).volumeMounts.find((mount) => mount.name === "identity");
    expect(mountOf("engine")).toEqual({ name: "identity", mountPath: "/var/run/polen/identity" });
    expect(mountOf("workbench")).toEqual({ name: "identity", mountPath: "/var/run/polen/identity", readOnly: true });
    expect(container("engine").env).toEqual(
      expect.arrayContaining([{ name: "POLEN_WORKLOAD_IDENTITY_DIR", value: "/var/run/polen/identity" }]),
    );
    expect(container("workbench").env?.map((variable) => variable.name)).not.toContain("POLEN_WORKLOAD_IDENTITY_DIR");
  });

  it("keeps the identity tokens outside the socket folder, which the agent's user cannot open", () => {
    const folderOf = (volume: string) =>
      container("workbench")
        .volumeMounts.find((mount) => mount.name === volume)
        ?.mountPath.replace(/^\/var\/run\//, "/run/");
    expect(folderOf("run")).toBeDefined();
    expect(folderOf("identity")).toBeDefined();
    expect(`${folderOf("identity")}/`.startsWith(`${folderOf("run")}/`)).toBe(false);
  });

  it("serves the identity keys on their own port, open only to the readers it lists", () => {
    type Policy = {
      spec: {
        ingress: {
          from: {
            namespaceSelector?: { matchLabels?: Record<string, string> };
            podSelector?: { matchLabels?: Record<string, string> };
          }[];
          ports: { port: number }[];
        }[];
      };
    };
    const policyOf = (rendered: Record<string, unknown>[]) =>
      rendered.find(
        (object) => object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-org",
      ) as Policy;
    const keysRules = (policy: Policy) =>
      policy.spec.ingress.filter((rule) => rule.ports.some((port) => port.port === 8093));
    expect(keysRules(policyOf(objects))).toEqual([]);
    const service = objects.find(
      (object) => object.kind === "Service" && (object.metadata as { name: string }).name === "polen-org",
    ) as { spec: { ports: { name: string; port: number }[] } };
    expect(service.spec.ports.map((port) => [port.name, port.port])).toEqual([
      ["http", 8091],
      ["keys", 8093],
    ]);

    const withReader = renderChart([
      "--set-json",
      'org.identityKeyReaders=[{"namespace":"vault","podLabels":{"app.kubernetes.io/name":"openbao"}}]',
    ]);
    const rules = keysRules(policyOf(withReader));
    expect(rules).toEqual([
      {
        from: [
          {
            namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "vault" } },
            podSelector: { matchLabels: { "app.kubernetes.io/name": "openbao" } },
          },
        ],
        ports: [{ protocol: "TCP", port: 8093 }],
      },
    ]);
    const otherRules = policyOf(withReader).spec.ingress.filter((rule) => !rules.includes(rule));
    expect(otherRules.flatMap((rule) => rule.ports.map((port) => port.port))).toEqual([8091]);
    expect(() =>
      renderChart(["--set-json", 'org.identityKeyReaders=[{"podLabels":{"app.kubernetes.io/name":"openbao"}}]']),
    ).toThrow();
  });

  it("lists agent images at the workbench's own tag and renders one egress policy per network profile", () => {
    const profiles = JSON.stringify({
      "reports-db": [{ to: [{ ipBlock: { cidr: "10.20.0.0/16" } }], ports: [{ protocol: "TCP", port: 3306 }] }],
    });
    const withChoices = renderChart([
      "--set-json",
      'computers.agentImages={"requests":"registry.example.com/northwind/polen-agent-requests"}',
      "--set-json",
      `computers.networkProfiles=${profiles}`,
    ]);
    const map = withChoices.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
    expect(JSON.parse(map.data["computer-options.json"] ?? "{}")).toEqual({
      agentImages: { requests: "registry.example.com/northwind/polen-agent-requests:0.1.0" },
      networkProfiles: ["reports-db"],
      maxDiskGi: 500,
    });
    expect(JSON.parse(configMap.data["computer-options.json"] ?? "{}")).toEqual({
      agentImages: {},
      networkProfiles: [],
      maxDiskGi: 500,
    });
    const policy = withChoices.find(
      (object) =>
        object.kind === "NetworkPolicy" &&
        (object.metadata as { name: string }).name === "polen-gateway-computers-reports-db",
    ) as { spec: Record<string, unknown> };
    expect(policy.spec).toEqual({
      podSelector: {
        matchLabels: {
          "app.kubernetes.io/name": "polen-computer",
          "app.kubernetes.io/instance": "polen",
          "polen.dev/network-profile": "reports-db",
        },
      },
      policyTypes: ["Egress"],
      egress: [{ to: [{ ipBlock: { cidr: "10.20.0.0/16" } }], ports: [{ protocol: "TCP", port: 3306 }] }],
    });
    const orgEnv = (
      withChoices.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-org",
      ) as { spec: { template: { spec: { containers: { env: { name: string; value?: string }[] }[] } } } }
    ).spec.template.spec.containers[0]?.env;
    expect(orgEnv).toEqual(
      expect.arrayContaining([
        { name: "POLEN_ORG_AGENT_IMAGES", value: "requests" },
        { name: "POLEN_ORG_NETWORK_PROFILES", value: "reports-db" },
        { name: "POLEN_ORG_AGENT_DISK", value: "20Gi" },
        { name: "POLEN_ORG_AGENT_MAX_DISK_GI", value: "500" },
      ]),
    );
    expect(() =>
      renderChart(["--set-json", 'computers.agentImages={"requests":"registry.example.com/agent:latest"}']),
    ).toThrow();
    expect(() =>
      renderChart(["--set-json", 'computers.agentImages={"Requests":"registry.example.com/agent"}']),
    ).toThrow();
    expect(() => renderChart(["--set-json", 'computers.networkProfiles={"reports-db":[]}'])).toThrow();
  });

  it("runs the agent's commands as their own user, and only the engine's group opens the workbench socket", () => {
    const env = Object.fromEntries((container("workbench").env ?? []).map((item) => [item.name, item.value]));
    const workbench = container("workbench").securityContext;
    expect(workbench).toMatchObject({
      runAsUser: 0,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      capabilities: { drop: ["ALL"] },
    });
    expect([...(workbench?.capabilities?.add ?? [])].sort()).toEqual([
      "CHOWN",
      "DAC_OVERRIDE",
      "FOWNER",
      "KILL",
      "SETGID",
      "SETUID",
    ]);
    expect(Number(env.POLEN_AGENT_UID)).toBeGreaterThan(0);
    expect(Number(env.POLEN_AGENT_GID)).toBeGreaterThan(0);
    expect(container("engine").securityContext?.runAsGroup).toBe(Number(env.POLEN_SOCKET_GID));
    expect(Number(env.POLEN_SOCKET_GID)).not.toBe(Number(env.POLEN_AGENT_GID));
    expect(container("engine").securityContext?.capabilities?.add).toBeUndefined();
  });

  it("gives the gateway a namespaced role and its secrets by reference only", () => {
    const kinds = objects.map((object) => object.kind);
    expect(kinds).not.toContain("ClusterRole");
    expect(kinds).not.toContain("Secret");
    const role = objects.find((object) => object.kind === "Role") as {
      rules: { resources: string[]; verbs: string[] }[];
    };
    expect(role.rules.flatMap((rule) => rule.resources).sort()).toEqual(
      ["persistentvolumeclaims", "pods", "secrets", "services", "statefulsets", "statefulsets/scale"].sort(),
    );
    expect(role.rules.find((rule) => rule.resources.includes("persistentvolumeclaims"))?.verbs).toEqual([
      "get",
      "patch",
    ]);
    expect(role.rules.find((rule) => rule.resources.includes("pods"))?.verbs).toEqual(["get", "patch"]);
    expect(role.rules.find((rule) => rule.resources.includes("services"))?.verbs).toEqual(["get", "create", "patch"]);
  });

  it("gives a computer one engine, and two slots with a port each only when handover is on", () => {
    expect(pod.containers.map((item) => item.name)).toEqual(["engine", "workbench"]);
    expect(rendered.service.spec).not.toHaveProperty("publishNotReadyAddresses");
    const on = renderChart([
      "--set",
      "computers.handover.enabled=true",
      "--set",
      "computers.handover.people={ada@northwind.example.com}",
    ]);
    const map = on.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
    const withSlots = parseComputerTemplate(map.data["computer.yaml"] ?? "");
    expect(slotPortsOf(withSlots)).toEqual({ a: 4310, b: 4320 });
    const computer = (slots: boolean) =>
      renderComputer(withSlots, { computer: "moss-ada", owner: "ada@northwind.example.com", shape: { slots } });
    const containersOf = (made: ReturnType<typeof computer>) =>
      (made.statefulSet.spec as { template: { spec: { containers: Container[] } } }).template.spec.containers;
    const [first, second] = containersOf(computer(true));
    expect(second?.name).toBe("engine-b");
    expect(second?.securityContext).toEqual(first?.securityContext);
    expect(second?.env).toEqual(
      expect.arrayContaining([
        { name: "POLEN_SLOT", value: "b" },
        { name: "POLEN_PORT", value: "4320" },
        { name: "POLEN_PEER_PORT", value: "4310" },
      ]),
    );
    expect(computer(true).service.spec).toMatchObject({ publishNotReadyAddresses: true });
    expect(containersOf(computer(false))).toEqual(pod.containers);
    const gateway = on.find(
      (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
    ) as { spec: { template: { spec: { containers: Container[] } } } };
    expect(gateway.spec.template.spec.containers[0]?.env).toContainEqual({
      name: "POLEN_HANDOVER_PEOPLE",
      value: "ada@northwind.example.com",
    });
  });

  it("reads the Drive master key from the gateway's own secret, only when it is there", () => {
    type EnvVar = { name: string; valueFrom?: { secretKeyRef?: { name: string; key: string; optional?: boolean } } };
    const deployment = objects.find(
      (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
    ) as {
      spec: { template: { spec: { containers: { env: EnvVar[] }[] } } };
    };
    const env = deployment.spec.template.spec.containers[0]?.env ?? [];
    expect(env.find((variable) => variable.name === "POLEN_DRIVE_MASTER_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "drive-master-key",
      optional: true,
    });
  });

  it("always runs the gateway with computers on Kubernetes, never the local mode", () => {
    type EnvVar = { name: string; value?: string };
    const deployment = objects.find(
      (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
    ) as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } };
    const env = deployment.spec.template.spec.containers[0]?.env ?? [];
    expect(env.find((variable) => variable.name === "POLEN_COMPUTERS")?.value).toBe("kubernetes");
    expect(env.some((variable) => variable.name === "POLEN_LOCAL_COMPUTERS")).toBe(false);
    expect(readFileSync(`${chart}/values.yaml`, "utf8")).not.toMatch(/local/i);
  });

  it("takes sign-in photos from Google's photo host unless told other hosts or none", () => {
    type EnvVar = { name: string; value?: string };
    const pictureHosts = (rendered: Record<string, unknown>[]) => {
      const deployment = rendered.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
      ) as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } };
      const env = deployment.spec.template.spec.containers[0]?.env ?? [];
      return env.find((variable) => variable.name === "POLEN_OIDC_PICTURE_HOSTS")?.value;
    };
    expect(pictureHosts(objects)).toBe("lh3.googleusercontent.com");
    const twoHosts = 'oidc.pictureHosts=["photos.northwind.example.com","lh3.googleusercontent.com"]';
    expect(pictureHosts(renderChart(["--set-json", twoHosts]))).toBe(
      "photos.northwind.example.com,lh3.googleusercontent.com",
    );
    expect(pictureHosts(renderChart(["--set-json", "oidc.pictureHosts=[]"]))).toBe("");
  });

  it("names the phone app's user agent to the gateway only when it is set", () => {
    const marker = (rendered: Record<string, unknown>[]) => {
      const deployment = rendered.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
      ) as { spec: { template: { spec: { containers: { env: { name: string; value?: string }[] }[] } } } };
      const env = deployment.spec.template.spec.containers[0]?.env ?? [];
      return env.find((variable) => variable.name === "POLEN_PHONE_APP_USER_AGENT")?.value;
    };
    expect(marker(objects)).toBeUndefined();
    expect(marker(renderChart(["--set", "phoneApp.userAgent=NorthwindApp/"]))).toBe("NorthwindApp/");
  });

  it("runs the Drive with its own key and database by reference, reachable only from computers", () => {
    type EnvVar = { name: string; value?: string; valueFrom?: { secretKeyRef?: { name: string; key: string } } };
    type Peer = { podSelector?: { matchLabels?: Record<string, string> } };
    type Policy = {
      metadata: { name: string };
      spec: {
        ingress?: { from: Peer[]; ports: { port: number }[] }[];
        egress?: { to?: Peer[]; ports?: { port: number }[] }[];
      };
    };
    const named = (kind: string, name: string) =>
      objects.find((object) => object.kind === kind && (object.metadata as { name: string }).name === name);
    const drive = named("Deployment", "polen-drive") as {
      spec: { template: { spec: { automountServiceAccountToken?: boolean; containers: { env: EnvVar[] }[] } } };
    };
    const env = drive.spec.template.spec.containers[0]?.env ?? [];
    const byName = (name: string) => env.find((variable) => variable.name === name);
    expect(byName("POLEN_DRIVE_MASTER_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "drive-master-key",
    });
    expect(byName("POLEN_DRIVE_DATABASE_URL")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "drive-database-url",
    });
    expect(byName("POLEN_IDENTITY_MASTER_KEY")).toBeUndefined();
    expect(byName("POLEN_DRIVE_GATEWAY_URL")?.value).toBe("http://polen-gateway.polen.svc:80");
    expect(byName("POLEN_DRIVE_BLOB_BUCKET")?.value).toBe("northwind-polen-drive");
    expect(
      (named("ServiceAccount", "polen-drive") as { automountServiceAccountToken: boolean })
        .automountServiceAccountToken,
    ).toBe(false);

    const policy = named("NetworkPolicy", "polen-drive") as Policy;
    const sources = (policy.spec.ingress ?? []).flatMap((rule) =>
      rule.from.map((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"]),
    );
    expect(sources).toEqual(["polen-computer", "polen-gateway", "polen-org"]);
    expect(byName("POLEN_DRIVE_BLOB_DIR")).toBeUndefined();
    expect(policy.spec.ingress?.[0]?.ports).toEqual([{ protocol: "TCP", port: 8090 }]);

    const computers = named("NetworkPolicy", "polen-gateway-computers") as Policy;
    const toDrive = (computers.spec.egress ?? []).find((rule) =>
      rule.to?.some((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"] === "polen-drive"),
    );
    expect(toDrive?.ports).toEqual([{ protocol: "TCP", port: 8090 }]);
  });

  it("runs document rooms only when asked, as one pod replaced whole, reachable from computers and the gateway", () => {
    type EnvVar = { name: string; value?: string; valueFrom?: { secretKeyRef?: { name: string; key: string } } };
    type Peer = { podSelector?: { matchLabels?: Record<string, string> } };
    type Policy = {
      spec: {
        ingress?: { from: Peer[]; ports: { port: number }[] }[];
        egress?: { to?: Peer[]; ports?: { port: number }[] }[];
      };
    };
    const isRooms = (object: Record<string, unknown>) => (object.metadata as { name: string }).name === "polen-rooms";
    expect(objects.filter(isRooms)).toEqual([]);

    const withRooms = renderChart(["--set", "rooms.enabled=true"]);
    const named = (kind: string) => withRooms.find((object) => object.kind === kind && isRooms(object));
    const rooms = named("Deployment") as {
      spec: {
        replicas: number;
        strategy: { type: string };
        template: { spec: { serviceAccountName: string; containers: { command: string[]; env: EnvVar[] }[] } };
      };
    };
    expect(rooms.spec.replicas).toBe(1);
    expect(rooms.spec.strategy).toEqual({ type: "Recreate" });
    expect(rooms.spec.template.spec.serviceAccountName).toBe("polen-drive");
    const container = rooms.spec.template.spec.containers[0];
    expect(container?.command).toEqual(["/usr/bin/tini", "--", "node", "apps/drive/src/room-main.ts"]);
    const byName = (name: string) => container?.env.find((variable) => variable.name === name);
    expect(byName("POLEN_DRIVE_MASTER_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "drive-master-key",
    });
    expect(byName("POLEN_DRIVE_DATABASE_URL")?.valueFrom?.secretKeyRef?.key).toBe("drive-database-url");
    expect(byName("POLEN_ROOMS_PORT")?.value).toBe("8094");

    const policy = named("NetworkPolicy") as Policy;
    const sources = (policy.spec.ingress ?? []).flatMap((rule) =>
      rule.from.map((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"]),
    );
    expect(sources).toEqual(["polen-computer", "polen-gateway", "polen-drive"]);
    expect(policy.spec.ingress?.[0]?.ports).toEqual([{ protocol: "TCP", port: 8094 }]);

    const computers = withRooms.find(
      (object) =>
        object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-gateway-computers",
    ) as Policy;
    const toRooms = (computers.spec.egress ?? []).find((rule) =>
      rule.to?.some((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"] === "polen-rooms"),
    );
    expect(toRooms?.ports).toEqual([{ protocol: "TCP", port: 8094 }]);

    const gateway = withRooms.find(
      (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-gateway",
    ) as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } };
    const gatewayEnv = gateway.spec.template.spec.containers[0]?.env ?? [];
    expect(gatewayEnv.find((variable) => variable.name === "POLEN_GATEWAY_ROOMS_URL")?.value).toBe(
      "http://polen-rooms.polen.svc:8094",
    );
    const driveDeployment = (chart: Record<string, unknown>[]) =>
      chart.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-drive",
      ) as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } };
    expect(
      driveDeployment(withRooms).spec.template.spec.containers[0]?.env.find(
        (variable) => variable.name === "POLEN_DRIVE_ROOMS_URL",
      )?.value,
    ).toBe("http://polen-rooms.polen.svc:8094");
    expect(
      driveDeployment(objects).spec.template.spec.containers[0]?.env.some(
        (variable) => variable.name === "POLEN_DRIVE_ROOMS_URL",
      ),
    ).toBe(false);
    const computerTemplate = (
      withRooms.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> }
    ).data["computer.yaml"];
    expect(computerTemplate).toContain("POLEN_DRIVE_ROOMS_URL");
    expect(configMap.data["computer.yaml"]).not.toContain("POLEN_DRIVE_ROOMS_URL");

    expect(byName("POLEN_DRIVE_ORG_URL")?.value).toBe("http://polen-org.polen.svc:8091");
    expect(byName("POLEN_DRIVE_ORG_KEY")?.valueFrom?.secretKeyRef?.name).toBe("polen-gateway");
    const toOrg = (policy.spec.egress ?? []).find((rule) =>
      rule.to?.some((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"] === "polen-org"),
    );
    expect(toOrg?.ports).toEqual([{ protocol: "TCP", port: 8091 }]);
    const orgPolicy = withRooms.find(
      (object) => object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-org",
    ) as Policy;
    const orgSources = (orgPolicy.spec.ingress ?? []).flatMap((rule) =>
      rule.from.map((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"]),
    );
    expect(orgSources).toContain("polen-rooms");
    const orgWithoutRooms = objects.find(
      (object) => object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-org",
    ) as Policy;
    expect(
      (orgWithoutRooms.spec.ingress ?? []).flatMap((rule) =>
        rule.from.map((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"]),
      ),
    ).not.toContain("polen-rooms");
  });

  it("runs the organization service with its keys by reference, open only to computers and the Drive", () => {
    type EnvVar = { name: string; value?: string; valueFrom?: { secretKeyRef?: { name: string; key: string } } };
    type Peer = {
      podSelector?: { matchLabels?: Record<string, string> };
      ipBlock?: { cidr: string; except?: string[] };
    };
    type Policy = {
      spec: {
        ingress?: { from: Peer[]; ports: { port: number }[] }[];
        egress?: { to?: Peer[]; ports?: { port: number }[] }[];
      };
    };
    const named = (kind: string, name: string) =>
      objects.find((object) => object.kind === kind && (object.metadata as { name: string }).name === name);
    const envOf = (name: string) =>
      (named("Deployment", name) as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } }).spec.template
        .spec.containers[0]?.env ?? [];

    const org = envOf("polen-org");
    const byName = (name: string) => org.find((variable) => variable.name === name);
    expect(byName("POLEN_ORG_MASTER_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "org-master-key",
    });
    expect(byName("POLEN_ORG_SECRET_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "org-secret-key",
    });
    expect(byName("POLEN_ORG_DATABASE_URL")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "org-database-url",
    });
    expect(byName("POLEN_ORG_ADMINS")?.value).toBe("it@northwind.example.com");
    expect(byName("POLEN_ORG_GATEWAY_URL")?.value).toBe("http://polen-gateway.polen.svc:80");
    expect(byName("POLEN_ORG_INTERNAL_URL")?.value).toBe("http://polen-org.polen.svc:8091");
    expect(byName("POLEN_ORG_PUBLIC_URL")?.value).toBe("https://polen.northwind.example.com");
    expect(byName("POLEN_IDENTITY_MASTER_KEY")).toBeUndefined();
    expect(byName("POLEN_DRIVE_MASTER_KEY")).toBeUndefined();
    expect(
      (named("ServiceAccount", "polen-org") as { automountServiceAccountToken: boolean }).automountServiceAccountToken,
    ).toBe(false);
    expect(
      envOf("polen-gateway").find((variable) => variable.name === "POLEN_ORG_MASTER_KEY")?.valueFrom?.secretKeyRef,
    ).toEqual({ name: "polen-gateway", key: "org-master-key" });

    const policy = named("NetworkPolicy", "polen-org") as Policy;
    const sources = (policy.spec.ingress ?? []).flatMap((rule) =>
      rule.from.map((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"]),
    );
    expect(sources).toEqual(["polen-computer", "polen-drive", "polen-gateway"]);
    const gateway = envOf("polen-gateway");
    expect(gateway.find((variable) => variable.name === "POLEN_GATEWAY_ORG_URL")?.value).toBe(
      "http://polen-org.polen.svc:8091",
    );
    expect(gateway.find((variable) => variable.name === "POLEN_GATEWAY_DRIVE_URL")?.value).toBe(
      "http://polen-drive.polen.svc:8090",
    );
    const toProviders = (policy.spec.egress ?? []).find((rule) => rule.ports?.some((port) => port.port === 443));
    expect(toProviders?.to?.[0]?.ipBlock?.except).toEqual(expect.arrayContaining(["10.0.0.0/8", "169.254.0.0/16"]));

    const drive = envOf("polen-drive");
    expect(drive.find((variable) => variable.name === "POLEN_DRIVE_ORG_URL")?.value).toBe(
      "http://polen-org.polen.svc:8091",
    );
    expect(drive.find((variable) => variable.name === "POLEN_DRIVE_ORG_KEY")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "drive-org-key",
    });
    expect(drive.find((variable) => variable.name === "POLEN_ORG_MASTER_KEY")).toBeUndefined();
    expect(drive.find((variable) => variable.name === "POLEN_DRIVE_PUBLIC_URL")?.value).toBe(
      "https://polen.northwind.example.com",
    );
    const drivePolicy = named("NetworkPolicy", "polen-drive") as Policy;
    const driveToOrg = (drivePolicy.spec.egress ?? []).find((rule) =>
      rule.to?.some((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"] === "polen-org"),
    );
    expect(driveToOrg?.ports).toEqual([{ protocol: "TCP", port: 8091 }]);

    const computers = named("NetworkPolicy", "polen-gateway-computers") as Policy;
    const toOrg = (computers.spec.egress ?? []).find((rule) =>
      rule.to?.some((peer) => peer.podSelector?.matchLabels?.["app.kubernetes.io/name"] === "polen-org"),
    );
    expect(toOrg?.ports).toEqual([{ protocol: "TCP", port: 8091 }]);
  });

  it("names the company agents' domain only when it is set, to the organization service and the Drive", () => {
    const agentsDomainOf = (rendered: Record<string, unknown>[], name: string, variable: string) => {
      const deployment = rendered.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === name,
      ) as { spec: { template: { spec: { containers: { env: { name: string; value?: string }[] }[] } } } };
      return deployment.spec.template.spec.containers[0]?.env.find((item) => item.name === variable);
    };
    expect(agentsDomainOf(objects, "polen-org", "POLEN_ORG_AGENTS_DOMAIN")).toBeUndefined();
    expect(agentsDomainOf(objects, "polen-drive", "POLEN_DRIVE_AGENTS_DOMAIN")).toBeUndefined();
    const withAgents = renderChart(["--set", "org.agentsDomain=agents.northwind.example.com"]);
    expect(agentsDomainOf(withAgents, "polen-org", "POLEN_ORG_AGENTS_DOMAIN")?.value).toBe(
      "agents.northwind.example.com",
    );
    expect(agentsDomainOf(withAgents, "polen-drive", "POLEN_DRIVE_AGENTS_DOMAIN")?.value).toBe(
      "agents.northwind.example.com",
    );
  });

  it("sends the organization service's database rule only to the listed ranges when they are set", () => {
    type Rule = { to?: { ipBlock?: { cidr: string } }[]; ports?: { protocol: string; port: number }[] };
    const databaseRule = (rendered: Record<string, unknown>[]) =>
      (
        (
          rendered.find(
            (object) => object.kind === "NetworkPolicy" && (object.metadata as { name: string }).name === "polen-org",
          ) as { spec: { egress?: Rule[] } }
        ).spec.egress ?? []
      ).find((rule) => rule.ports?.some((port) => port.port === 5432));
    expect(databaseRule(objects)).toEqual({ ports: [{ protocol: "TCP", port: 5432 }] });
    const narrowed = renderChart(["--set", "org.databaseCidrs={10.20.30.0/24,10.20.31.0/24}"]);
    expect(databaseRule(narrowed)).toEqual({
      ports: [{ protocol: "TCP", port: 5432 }],
      to: [{ ipBlock: { cidr: "10.20.30.0/24" } }, { ipBlock: { cidr: "10.20.31.0/24" } }],
    });
  });

  it("turns e-mail on only with an SMTP host, with the password by reference and one more egress port", () => {
    type EnvVar = {
      name: string;
      value?: string;
      valueFrom?: { secretKeyRef?: { name: string; key: string; optional?: boolean } };
    };
    type Rule = { to?: { ipBlock?: { cidr: string; except?: string[] } }[]; ports?: { port: number }[] };
    const orgOf = (rendered: Record<string, unknown>[]) => {
      const named = (kind: string) =>
        rendered.find((object) => object.kind === kind && (object.metadata as { name: string }).name === "polen-org");
      return {
        env:
          (named("Deployment") as { spec: { template: { spec: { containers: { env: EnvVar[] }[] } } } }).spec.template
            .spec.containers[0]?.env ?? [],
        egress: (named("NetworkPolicy") as { spec: { egress?: Rule[] } }).spec.egress ?? [],
      };
    };
    const off = orgOf(objects);
    expect(off.env.filter((variable) => /SMTP|MAIL/.test(variable.name))).toEqual([]);
    expect(off.egress.some((rule) => rule.ports?.some((port) => port.port === 587))).toBe(false);

    const on = orgOf(
      renderChart([
        "--set",
        "org.mail.host=smtp.northwind.example.com",
        "--set",
        "org.mail.user=apikey",
        "--set",
        "org.mail.from=polen@northwind.example.com",
      ]),
    );
    const value = (name: string) => on.env.find((variable) => variable.name === name);
    expect(value("POLEN_ORG_SMTP_HOST")?.value).toBe("smtp.northwind.example.com");
    expect(value("POLEN_ORG_SMTP_PORT")?.value).toBe("587");
    expect(value("POLEN_ORG_SMTP_USER")?.value).toBe("apikey");
    expect(value("POLEN_ORG_MAIL_FROM")?.value).toBe("polen@northwind.example.com");
    expect(value("POLEN_ORG_MAIL_LANGUAGE")?.value).toBe("en");
    expect(value("POLEN_ORG_SMTP_PASSWORD")?.valueFrom?.secretKeyRef).toEqual({
      name: "polen-gateway",
      key: "smtp-password",
      optional: true,
    });
    const smtp = on.egress.find((rule) => rule.ports?.some((port) => port.port === 587));
    expect(smtp?.to?.[0]?.ipBlock?.except).toEqual(expect.arrayContaining(["10.0.0.0/8", "169.254.0.0/16"]));
    expect(() => renderChart(["--set", "org.mail.host=smtp.northwind.example.com"])).toThrow(/org.mail.from/);
  });

  it("sends phone notices only with an address, signed in with a token of the notice service's audience", () => {
    type Container = {
      env: { name: string; value?: string }[];
      volumeMounts: { name: string; mountPath: string; readOnly?: boolean }[];
    };
    type Volume = { name: string; projected?: { sources: unknown[] } };
    const orgOf = (rendered: Record<string, unknown>[]) => {
      const deployment = rendered.find(
        (object) => object.kind === "Deployment" && (object.metadata as { name: string }).name === "polen-org",
      ) as { spec: { template: { spec: { containers: Container[]; volumes: Volume[] } } } };
      const spec = deployment.spec.template.spec;
      return { container: spec.containers[0], volumes: spec.volumes };
    };
    const off = orgOf(objects);
    expect(off.container?.env.filter((variable) => /PHONE_NOTICES/.test(variable.name))).toEqual([]);
    expect(off.volumes.map((volume) => volume.name)).toEqual(["tmp"]);

    const url = "org.phoneNotices.url=http://notices.northwind.svc:3001";
    const on = orgOf(renderChart(["--set", url, "--set", "org.phoneNotices.audience=notices"]));
    const value = (name: string) => on.container?.env.find((variable) => variable.name === name)?.value;
    expect(value("POLEN_ORG_PHONE_NOTICES_URL")).toBe("http://notices.northwind.svc:3001");
    expect(value("POLEN_ORG_PHONE_NOTICES_TOKEN_FILE")).toBe("/var/run/secrets/polen/phone-notices/token");
    expect(on.container?.volumeMounts.at(-1)).toEqual({
      name: "phone-notices-token",
      mountPath: "/var/run/secrets/polen/phone-notices",
      readOnly: true,
    });
    expect(on.volumes.at(-1)?.projected?.sources).toEqual([
      { serviceAccountToken: { path: "token", audience: "notices", expirationSeconds: 3600 } },
    ]);
    expect(() => renderChart(["--set", url])).toThrow(/org.phoneNotices.audience/);
  });

  it("keeps warm slots only when asked, with a computer's images and requests and no network", () => {
    type SlotContainer = { name: string; image: string; resources: unknown; command: string[] };
    type Slot = {
      spec: { replicas: number; template: { spec: { priorityClassName: string; containers: SlotContainer[] } } };
    };
    const named = (rendered: Record<string, unknown>[], kind: string, name: string) =>
      rendered.find((object) => object.kind === kind && (object.metadata as { name: string }).name === name);
    expect(named(objects, "Deployment", "polen-warm-slot")).toBeUndefined();
    expect(() => renderChart(["--set", "computers.warmSlots=1"])).toThrow(/warmSlotPriorityClass/);

    const warm = renderChart([
      "--set",
      "computers.warmSlots=2",
      "--set",
      "computers.warmSlotPriorityClass=polen-warm-slot",
    ]);
    const slot = named(warm, "Deployment", "polen-warm-slot") as Slot;
    expect(slot.spec.replicas).toBe(2);
    expect(slot.spec.template.spec.priorityClassName).toBe("polen-warm-slot");
    const slotContainer = (name: string) =>
      slot.spec.template.spec.containers.find((item) => item.name === name) as SlotContainer;
    const computerContainers = (rendered.statefulSet.spec as { template: { spec: { containers: SlotContainer[] } } })
      .template.spec.containers;
    for (const name of ["engine", "workbench"]) {
      const computer = computerContainers.find((item) => item.name === name) as SlotContainer;
      expect(slotContainer(name).image).toBe(computer.image);
      expect(slotContainer(name).resources).toEqual(computer.resources);
      expect(slotContainer(name).command).toEqual(["sleep", "infinity"]);
    }
    const policy = named(warm, "NetworkPolicy", "polen-warm-slot") as {
      spec: { policyTypes: string[]; ingress?: unknown[]; egress?: unknown[] };
    };
    expect(policy.spec.policyTypes).toEqual(["Ingress", "Egress"]);
    expect(policy.spec.ingress).toBeUndefined();
    expect(policy.spec.egress).toBeUndefined();
  });

  it("lets computers prefer a warm slot's node only when asked", () => {
    type Affinity = {
      podAffinity?: {
        preferredDuringSchedulingIgnoredDuringExecution?: {
          weight: number;
          podAffinityTerm: { topologyKey: string; labelSelector: { matchLabels: Record<string, string> } };
        }[];
      };
    };
    const affinityOf = (rendered: Record<string, unknown>[]) => {
      const map = rendered.find((object) => object.kind === "ConfigMap") as { data: Record<string, string> };
      const computer = renderComputer(parseComputerTemplate(map.data["computer.yaml"] ?? ""), {
        computer: "moss-ada",
        owner: "ada@northwind.example.com",
      });
      return (computer.statefulSet.spec as { template: { spec: { affinity?: Affinity } } }).template.spec.affinity;
    };
    expect(affinityOf(objects)).toBeUndefined();
    const preferred = affinityOf(renderChart(["--set", "computers.preferWarmSlotNode=true"]));
    expect(preferred?.podAffinity?.preferredDuringSchedulingIgnoredDuringExecution).toEqual([
      {
        weight: 100,
        podAffinityTerm: {
          topologyKey: "kubernetes.io/hostname",
          labelSelector: {
            matchLabels: { "app.kubernetes.io/name": "polen-warm-slot", "app.kubernetes.io/instance": "polen" },
          },
        },
      },
    ]);
  });
});
