import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { deriveComputerKey, identityHeaders, signIdentity } from "@polen/identity";
import { KubernetesApi, inClusterNamespace, inClusterTransport } from "../src/kubernetes/client.ts";
import { KubernetesComputers } from "../src/kubernetes/computers.ts";
import { parseComputerTemplate } from "../src/kubernetes/template.ts";

const origin = "https://polen.northwind.example.com";
const ada = { sub: "1001", email: "ada@northwind.example.com", name: "Ada" };
const master = randomBytes(32);
const text = readFileSync("/config/computer.yaml", "utf8");
const api = new KubernetesApi({ transport: inClusterTransport(), namespace: inClusterNamespace() });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const say = (line: string) => process.stdout.write(`${line}\n`);

const gateway = (version: string) =>
  new KubernetesComputers({
    api,
    issuer: "https://accounts.google.com",
    template: parseComputerTemplate(text.replaceAll("polen-check:v1", `polen-check:${version}`)),
    identityMasterKey: master,
    port: 4310,
    idleSeconds: 1800,
    betweenHandoversMs: 0,
    log: say,
    sweep: false,
  });

async function until<T>(what: string, limitMs: number, read: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null) return value;
    await sleep(500);
  }
  throw new Error(`timed out: ${what}`);
}

let computers = gateway("v1");
const name = computers.nameFor(ada);
const key = deriveComputerKey(master, name);
const podName = `${name}-0`;

type Answer = { status: number; body: string };

function send(url: URL, method: string, path: string, body?: string): Promise<Answer> {
  return new Promise((resolve) => {
    const request = httpRequest(new URL(path, url), {
      method,
      agent: false,
      headers: {
        ...identityHeaders(signIdentity({ key, method, target: path, person: ada, computer: name })),
        origin,
        "x-polen": "1",
        ...(body ? { "content-type": "application/json" } : {}),
      },
    });
    request.on("error", (error) => resolve({ status: 0, body: error.message }));
    request.on("response", (response) => {
      let answer = "";
      response.on("data", (data: Buffer) => (answer += data.toString("utf8")));
      response.on("error", (error) => resolve({ status: 0, body: error.message }));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body: answer }));
    });
    request.end(body);
  });
}

async function podNow() {
  const pod = await api.getPod(podName);
  const images = Object.fromEntries((pod?.spec?.containers ?? []).map((item) => [item.name, item.image ?? ""]));
  return { uid: String(pod?.metadata.uid), images };
}

const opened = await until("the first start", 120_000, async () => {
  const result = await computers.open(ada);
  return result.state === "ready" ? result.target : null;
});
say(`started at ${opened.url.port}`);
const before = await podNow();

const failures: string[] = [];
const created: string[] = [];
let slowest = 0;
let calls = 0;
let on = true;
const load = (async () => {
  const all: Promise<void>[] = [];
  for (let turn = 0; on; turn += 1) {
    const write = turn % 5 === 0;
    all.push(
      (async () => {
        const at = Date.now();
        const result = await computers.open(ada);
        if (result.state !== "ready") {
          failures.push(result.state);
          return;
        }
        const answer = await send(
          result.target.url,
          write ? "POST" : "GET",
          "/api/conversations",
          write ? JSON.stringify({ kind: "chat" }) : undefined,
        );
        calls += 1;
        slowest = Math.max(slowest, Date.now() - at);
        if (answer.status !== 200 && answer.status !== 201) failures.push(`${answer.status} ${answer.body}`);
        else if (write) created.push((JSON.parse(answer.body) as { conversation: { id: string } }).conversation.id);
      })(),
    );
    await sleep(40);
  }
  await Promise.all(all);
})();

for (const [version, container, port] of [
  ["v2", "engine-b", "4320"],
  ["v3", "engine", "4310"],
] as const) {
  computers = gateway(version);
  await until(`moving to ${version}`, 90_000, async () => {
    computers.touch(name);
    await computers.sweep();
    const result = await gateway(version).open(ada);
    return result.state === "ready" && result.target.url.port === port ? true : null;
  });
  const pod = await podNow();
  if (pod.uid !== before.uid) throw new Error("the pod was replaced");
  if (!pod.images[container]?.endsWith(`:${version}`)) throw new Error(`${container} runs ${pod.images[container]}`);
  if ((await computers.version(name)).outdated) throw new Error("the person would still see the update button");
  say(`${version} answers in ${container}, same pod`);
  await sleep(11_000);
}

on = false;
await load;
const target = await computers.open(ada);
if (target.state !== "ready") throw new Error("not ready at the end");
let kept = 0;
for (const id of created) {
  if ((await send(target.target.url, "GET", `/api/conversations/${id}`)).status === 200) kept += 1;
}
say(JSON.stringify({ calls, failures: failures.length, slowestMs: slowest, created: created.length, kept }));
if (failures.length > 0) say(failures.slice(0, 10).join("\n"));
process.exit(failures.length === 0 && kept === created.length && created.length > 0 ? 0 : 1);
