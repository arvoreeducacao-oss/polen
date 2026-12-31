import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const conversation = await current.engine.services.repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  await current.engine.services.repository.updateConversation(conversation.id, { title: "Sales tools" });
  const artifact = await artifacts.create({
    conversationId: conversation.id,
    projectId: null,
    title: "Quote builder",
    kind: "react",
    language: "jsx",
    content: "export default function App() { return <h1>Quote</h1>; }",
  });
  return { ...current, artifacts, artifact, conversation };
}

describe("artifact routes", () => {
  it("list artifacts with their conversation title and search them", async () => {
    const { get } = await setup();
    const listed = (await (await get("/api/artifacts")).json()) as {
      artifacts: { title: string; conversationTitle: string }[];
    };
    expect(listed.artifacts).toEqual([
      expect.objectContaining({ title: "Quote builder", conversationTitle: "Sales tools" }),
    ]);
    const searched = (await (await get("/api/artifacts?search=sales")).json()) as { artifacts: unknown[] };
    expect(searched.artifacts).toHaveLength(1);
    const missing = (await (await get("/api/artifacts?search=100%25")).json()) as { artifacts: unknown[] };
    expect(missing.artifacts).toHaveLength(0);
  });

  it("list the files that artifact versions keep, so the library shows each one once", async () => {
    const { get, artifacts, conversation } = await setup();
    await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Hero image",
      kind: "image",
      language: null,
      content: "a green hero image",
      fileId: "file_hero",
    });
    const listed = (await (await get("/api/artifacts")).json()) as { fileIds: string[] };
    expect(listed.fileIds).toEqual(["file_hero"]);
  });

  it("need a session", async () => {
    const { engine, anonymous } = await setup();
    expect((await engine.app.request("http://127.0.0.1:4999/api/artifacts")).status).toBe(401);
    expect((await anonymous("/api/artifacts")).status).toBe(401);
  });

  it("serve a signed preview without a session, inside a sandbox with no network", async () => {
    const { get, anonymous, artifact } = await setup();
    const { url } = (await (await get(`/api/artifacts/${artifact.id}/versions/1/preview-url?theme=dark`)).json()) as {
      url: string;
    };
    const preview = await anonymous(url);
    expect(preview.status).toBe(200);
    const policy = preview.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toContain("allow-same-origin");
    const html = await preview.text();
    expect(html).toContain("/api/artifact-runtime/react.js");
    expect(html).toContain("_jsxruntime");

    const tampered = url.replace(/sig=[^&]+/, "sig=forged");
    expect((await anonymous(tampered)).status).toBe(403);
    const otherVersion = url.replace(`/${artifact.id}/1?`, `/${artifact.id}/2?`);
    expect((await anonymous(otherVersion)).status).toBe(403);
  });

  it("serve the runtime without a session", async () => {
    const { anonymous } = await setup();
    const runtime = await anonymous("/api/artifact-runtime/react.js");
    expect(runtime.status).toBe(200);
    expect(await runtime.text()).toContain("__polenRequire");
    expect((await anonymous("/api/artifact-runtime/other.js")).status).toBe(404);
  });

  it("download the source and export one HTML file", async () => {
    const { get, artifact } = await setup();
    const download = await get(`/api/artifacts/${artifact.id}/versions/1/download`);
    expect(download.headers.get("content-disposition")).toContain('filename="quote-builder.jsx"');
    expect(await download.text()).toContain("<h1>Quote</h1>");
    const exported = await get(`/api/artifacts/${artifact.id}/versions/1/export`);
    expect(exported.headers.get("content-disposition")).toContain('filename="quote-builder.html"');
    const html = await exported.text();
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).not.toContain("/api/artifact-runtime/");
    expect(html).toContain("__polenRequire");
  });

  it("move an artifact to a project and back out, and refuse a project that does not exist", async () => {
    const { send, get, artifact } = await setup();
    const created = (await (
      await send("/api/projects", "POST", { name: "Billing", description: "", instructions: "" })
    ).json()) as { project: { id: string } };
    const moved = await send(`/api/artifacts/${artifact.id}`, "PATCH", { projectId: created.project.id });
    expect(moved.status).toBe(200);
    const inProject = (await (await get(`/api/artifacts?projectId=${created.project.id}`)).json()) as {
      artifacts: { id: string }[];
    };
    expect(inProject.artifacts.map((item) => item.id)).toEqual([artifact.id]);
    expect((await send(`/api/artifacts/${artifact.id}`, "PATCH", { projectId: "project_missing" })).status).toBe(404);
    expect((await send(`/api/artifacts/${artifact.id}`, "PATCH", {})).status).toBe(400);
    const out = (await (await send(`/api/artifacts/${artifact.id}`, "PATCH", { projectId: null })).json()) as {
      artifact: { projectId: string | null };
    };
    expect(out.artifact.projectId).toBeNull();
  });

  it("restore an old version as a new latest version", async () => {
    const { send, get, artifacts, artifact } = await setup();
    await artifacts.addVersion(artifact.id, { content: "export default function App() { return <h1>Two</h1>; }" });
    const restored = await send(`/api/artifacts/${artifact.id}/versions/1/restore`, "POST");
    expect(restored.status).toBe(201);
    const body = (await restored.json()) as { artifact: { latestVersion: number } };
    expect(body.artifact.latestVersion).toBe(3);
    const latest = (await (await get(`/api/artifacts/${artifact.id}/versions/3`)).json()) as {
      version: { content: string };
    };
    expect(latest.version.content).toContain("<h1>Quote</h1>");
    expect((await send(`/api/artifacts/${artifact.id}/versions/3/restore`, "POST")).status).toBe(200);
    expect((await send(`/api/artifacts/${artifact.id}/versions/9/restore`, "POST")).status).toBe(404);
  });

  it("rename, delete and report missing artifacts", async () => {
    const { send, get, artifact } = await setup();
    expect((await send(`/api/artifacts/${artifact.id}`, "PATCH", { title: "Quote tool" })).status).toBe(200);
    expect(
      ((await (await get(`/api/artifacts/${artifact.id}`)).json()) as { artifact: { title: string } }).artifact.title,
    ).toBe("Quote tool");
    expect((await send(`/api/artifacts/${artifact.id}`, "DELETE")).status).toBe(200);
    expect((await get(`/api/artifacts/${artifact.id}`)).status).toBe(404);
    expect((await get(`/api/artifacts/${artifact.id}/versions/9`)).status).toBe(404);
  });

  it("write a working folder with a first commit for the code area", async () => {
    const { send, artifact, dataDir } = await setup();
    const response = await send(`/api/artifacts/${artifact.id}/versions/1/open-in-code`, "POST");
    expect(response.status).toBe(201);
    const result = (await response.json()) as { folder: string; files: string[]; git: boolean };
    expect(result.folder.startsWith(dataDir)).toBe(true);
    expect(result.files).toContain("src/App.jsx");
    expect(result.files).toContain("package.json");
    expect(result.git).toBe(true);
    const log = execFileSync("git", ["log", "--format=%s", "--name-only"], { cwd: result.folder, encoding: "utf8" });
    expect(log).toContain(`${artifact.title}, version 1`);
    expect(log).toContain("src/App.jsx");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: result.folder, encoding: "utf8" })).toBe("");
    const again = await send(`/api/artifacts/${artifact.id}/versions/1/open-in-code`, "POST");
    expect(again.status).toBe(200);
    expect(((await again.json()) as { git: boolean }).git).toBe(true);
  });
});
