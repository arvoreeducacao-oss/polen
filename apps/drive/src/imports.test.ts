import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  driveAppInternalApprovalPath,
  driveAppInternalAuthorizePath,
  type DriveItem,
  type DrivePageManifest,
  type DriveStatusHistory,
  type DriveVersion,
} from "@polen/shared";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let pages: DriveItem;

const redirectUri = "http://localhost:33418/callback";
const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });

async function signIn(who: Who) {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Northwind Import" }),
  });
  const clientId = String(((await registered.json()) as Record<string, unknown>).client_id);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorized = await drive.fromGateway(driveAppInternalAuthorizePath, {
    person: person(who),
    params: {
      clientId,
      redirectUri,
      responseType: "code",
      codeChallenge: challenge,
      codeChallengeMethod: "S256",
      scope: "drive:read drive:write offline_access",
      resource: null,
    },
    decision: "allow",
  });
  const exchanged = await drive.raw("/drive/apps/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: String(authorized.json.code),
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }).toString(),
  });
  return String(((await exchanged.json()) as Record<string, unknown>).access_token);
}

let rpcId = 0;

async function tool(accessToken: string, name: string, args: Record<string, unknown> = {}) {
  rpcId += 1;
  const response = await drive.raw("/drive/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  const json = (await response.json()) as { result?: { content: { text: string }[]; isError?: boolean } };
  const text = json.result?.content[0]?.text ?? "";
  return {
    isError: json.result?.isError === true,
    text,
    value: json.result?.isError ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

const html = (text: string) => `<!doctype html><title>Rollout</title><p>${text}</p>`;

const history = [
  { ref: "plan.v1", tab: "plan", at: "2026-10-02T10:00:00.000Z", label: "in-review", html: html("plan one") },
  { ref: "document.v1", tab: "document", at: "2026-10-01T09:00:00.000Z", label: "draft", html: html("doc one") },
  { ref: "document.v2", tab: "document", at: "2026-10-03T11:00:00.000Z", label: "decided", html: html("doc two") },
];

async function setAppWrites(value: "allow" | "ask" | "deny") {
  await drive.call("ada", "PUT", "/admin/policy", {
    sharing: "editors",
    teamFolders: "admins",
    trashDays: 30,
    offlineCopyDays: 30,
    aiReadsDrive: true,
    appWrites: value,
  });
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  pages = (await drive.call("ada", "POST", "/folders", { title: "Pages", parentId: null })).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${pages.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  await setAppWrites("allow");
});

afterAll(async () => {
  await drive.close();
});

describe("importing a page with its history", () => {
  it("is for company admins only", async () => {
    const grace = await signIn("grace");
    const refused = await tool(grace, "drive_import_page", {
      alias: "shelf:rollout",
      title: "Rollout",
      folderId: pages.id,
      entries: history,
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe("You cannot do this on that item.");
  });

  it("replays every tab version in date order with its original date and status", async () => {
    const ada = await signIn("ada");
    const done = await tool(ada, "drive_import_page", {
      alias: "shelf:rollout",
      title: "Rollout",
      folderId: pages.id,
      entries: history,
      status: { label: "delivered", at: "2026-10-05T12:00:00.000Z" },
      source: { owner: "grace", seat: "rollout-plan" },
      model: "Hive",
    });
    expect(done.isError).toBe(false);
    expect(done.value).toMatchObject({ title: "Rollout", status: "delivered", created: true, skipped: [] });
    expect(done.value?.imported).toEqual(["document.v1", "plan.v1", "document.v2"]);
    const id = String(done.value?.id);

    const versions = (await drive.call("ada", "GET", `/items/${id}/versions`)).json.versions as DriveVersion[];
    expect(versions.map((version) => version.createdAt).sort()).toEqual([
      "2026-10-01T09:00:00.000Z",
      "2026-10-02T10:00:00.000Z",
      "2026-10-03T11:00:00.000Z",
    ]);
    expect(versions.every((version) => version.madeBy?.type === "ai")).toBe(true);
    const latest = (await drive.call("ada", "GET", `/items/${id}/versions/3`)).json.manifest as DrivePageManifest;
    expect(latest.tabs.document?.map((entry) => [entry.number, entry.createdAt, entry.label])).toEqual([
      [1, "2026-10-01T09:00:00.000Z", "draft"],
      [2, "2026-10-03T11:00:00.000Z", "decided"],
    ]);
    expect(latest.tabs.plan?.map((entry) => entry.createdAt)).toEqual(["2026-10-02T10:00:00.000Z"]);

    const status = (await drive.call("ada", "GET", `/items/${id}/status`)).json as unknown as DriveStatusHistory;
    expect(status.history.map((change) => [change.status, change.at]).reverse()).toEqual([
      ["draft", "2026-10-01T09:00:00.000Z"],
      ["in-review", "2026-10-02T10:00:00.000Z"],
      ["decided", "2026-10-03T11:00:00.000Z"],
      ["delivered", "2026-10-05T12:00:00.000Z"],
    ]);
    const item = (await drive.call("ada", "GET", `/items/${id}`)).json as DriveItem;
    expect(item.createdAt).toBe("2026-10-01T09:00:00.000Z");
  });

  it("goes on where it stopped, and records a status that went back as reopened", async () => {
    const ada = await signIn("ada");
    const more = await tool(ada, "drive_import_page", {
      alias: "shelf:rollout",
      title: "Rollout",
      folderId: pages.id,
      entries: [
        ...history,
        { ref: "lens.v1", tab: "lens", at: "2026-10-06T08:00:00.000Z", label: "in-review-fix", html: html("lens") },
        {
          ref: "screens.proposal",
          tab: "screens",
          at: "2026-10-06T09:00:00.000Z",
          link: { url: "https://screens.northwind.example.com/p/7", title: "Screens" },
        },
      ],
    });
    expect(more.isError).toBe(false);
    expect(more.value).toMatchObject({
      created: false,
      imported: ["lens.v1", "screens.proposal"],
      status: "in-review",
    });
    expect(more.value?.skipped).toEqual(["document.v1", "plan.v1", "document.v2"]);
    const status = (await drive.call("ada", "GET", `/items/${String(more.value?.id)}/status`))
      .json as unknown as DriveStatusHistory;
    expect(status.history[0]).toMatchObject({ status: "in-review", label: "in-review-fix", reopened: true });
  });

  it("opens an imported page by its old address, for people who can open it", async () => {
    const ada = await signIn("ada");
    const grace = await signIn("grace");
    const lin = await signIn("lin");
    expect((await tool(ada, "drive_open_alias", { alias: "shelf:rollout" })).value).toMatchObject({ title: "Rollout" });
    expect((await tool(grace, "drive_open_alias", { alias: "shelf:rollout" })).value).toMatchObject({
      title: "Rollout",
    });
    expect((await tool(lin, "drive_open_alias", { alias: "shelf:rollout" })).text).toBe(
      "Not found, or you cannot open it.",
    );
    expect((await tool(ada, "drive_open_alias", { alias: "shelf:nothing-here" })).isError).toBe(true);
  });

  it("answers the old address to the interface too, for people who can open the page", async () => {
    const opened = await drive.call("grace", "GET", `/aliases/${encodeURIComponent("shelf:rollout")}`);
    expect(opened.status).toBe(200);
    expect((opened.json.item as DriveItem).title).toBe("Rollout");
    expect((await drive.call("lin", "GET", `/aliases/${encodeURIComponent("shelf:rollout")}`)).status).toBe(404);
    expect((await drive.call("grace", "GET", "/aliases/not-an-alias")).status).toBe(404);
  });

  it("does not import over a page that already has the title in that folder", async () => {
    const ada = await signIn("ada");
    await drive.call("ada", "POST", "/pages/publish", {
      title: "Launch notes",
      folderId: pages.id,
      tab: "document",
      html: html("already here"),
    });
    const clash = await tool(ada, "drive_import_page", {
      alias: "shelf:launch-notes",
      title: "Launch notes",
      folderId: pages.id,
      entries: history,
    });
    expect(clash.text).toBe("A page with that title already exists in the folder, so nothing was imported.");
  });

  it("asks with what a person reads: the folder, who sees it and the dates, never the old address", async () => {
    await setAppWrites("ask");
    try {
      const ada = await signIn("ada");
      const asked = await tool(ada, "drive_import_page", {
        alias: "shelf:onboarding",
        title: "Onboarding",
        folderId: pages.id,
        entries: history,
        status: { label: "in-review-waiting", at: "2026-10-05T12:00:00.000Z" },
      });
      expect(asked.isError).toBe(true);
      const approvalId = /approvalId "(pdw_[A-Za-z0-9_-]{24})"/.exec(asked.text)?.[1];
      const viewed = await drive.fromGateway(driveAppInternalApprovalPath, {
        person: person("ada"),
        approvalId,
        decision: "view",
      });
      expect(viewed.json).toMatchObject({
        ok: true,
        status: "pending",
        summary: {
          tool: "import_page",
          title: "Onboarding",
          folder: "Pages",
          preview: "",
          audience: { company: false, groups: [], groupCount: 0, people: 2 },
          history: { versions: 3, from: "2026-10-01T09:00:00.000Z", to: "2026-10-03T11:00:00.000Z" },
          status: "in-review",
        },
      });
      expect(JSON.stringify(viewed.json)).not.toContain("shelf:");
    } finally {
      await setAppWrites("allow");
    }
  });
});
