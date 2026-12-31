import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cellOptionId,
  documentCellContent,
  driveAppInternalApprovalPath,
  driveAppInternalAuthorizePath,
  isDocumentTable,
  type DocumentBlock,
  type DriveCommentList,
  type DriveItem,
} from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let board: DriveItem;
let notes: DriveItem;

const redirectUri = "http://localhost:33418/callback";
const person = (who: Who) => ({ sub: `sub-${who}`, email: `${who}@northwind.example.com`, name: who });

async function signIn(who: Who, scope = "drive:read drive:write offline_access") {
  const registered = await drive.raw("/drive/apps/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: [redirectUri], client_name: "Claude Code" }),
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
      scope,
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

function approvalIdIn(text: string): string {
  const found = /approvalId "(pdw_[A-Za-z0-9_-]{24})"/.exec(text)?.[1];
  if (!found) throw new Error(`no approval id in: ${text}`);
  return found;
}

async function decide(who: Who, approvalId: string, decision: string) {
  return drive.fromGateway(driveAppInternalApprovalPath, { person: person(who), approvalId, decision });
}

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

async function titlesIn(folderId: string): Promise<string[]> {
  const listed = (await drive.call("ada", "GET", `/folders/${folderId}/children`)).json as { items: DriveItem[] };
  return listed.items.map((item) => item.title);
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  board = (await drive.call("ada", "POST", "/folders", { title: "Board", parentId: null })).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
  await drive.call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "viewer",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("saving from another AI tool", () => {
  it("asks the person first, and saves only the exact request they allowed, once", async () => {
    const grace = await signIn("grace");
    const args = {
      title: "Launch notes",
      format: "markdown",
      content: "# Launch\nShip on Monday.",
      parentId: board.id,
    };
    const asked = await tool(grace, "drive_create", args);
    expect(asked.isError).toBe(true);
    expect(asked.text).toContain(`${testPublicUrl}/gateway/drive/approvals/`);
    const approvalId = approvalIdIn(asked.text);
    expect(await titlesIn(board.id)).toEqual([]);

    const viewed = await decide("grace", approvalId, "view");
    expect(viewed.json).toMatchObject({
      ok: true,
      app: "Claude Code",
      status: "pending",
      summary: {
        tool: "create",
        title: "Launch notes",
        folder: "Board",
        preview: "# Launch Ship on Monday.",
        audience: { company: false, groups: [], groupCount: 0, people: 3 },
      },
    });
    expect((await decide("lin", approvalId, "allow_once")).json).toEqual({ ok: false });

    const stillWaiting = await tool(grace, "drive_create", { ...args, approvalId });
    expect(stillWaiting.isError).toBe(true);
    expect(stillWaiting.text).toContain(approvalId);

    expect((await decide("grace", approvalId, "allow_once")).json).toMatchObject({ ok: true, status: "allowed" });
    const changed = await tool(grace, "drive_create", { ...args, content: "# Launch\nShip on Friday.", approvalId });
    expect(changed.isError).toBe(true);
    expect(approvalIdIn(changed.text)).not.toBe(approvalId);

    const saved = await tool(grace, "drive_create", { ...args, approvalId });
    expect(saved.isError).toBe(false);
    expect(saved.value).toMatchObject({ kind: "artifact", title: "Launch notes", version: 1 });
    expect(await titlesIn(board.id)).toEqual(["Launch notes"]);

    const replayed = await tool(grace, "drive_create", { ...args, approvalId });
    expect(replayed.isError).toBe(true);
    expect(await titlesIn(board.id)).toEqual(["Launch notes"]);
    notes = (await drive.call("ada", "GET", `/items/${String(saved.value?.id)}`)).json as DriveItem;
  });

  it("keeps a no, and lets the person allow an app always", async () => {
    const grace = await signIn("grace");
    const refused = await tool(grace, "drive_create_folder", { title: "Drafts", parentId: board.id });
    const refusedId = approvalIdIn(refused.text);
    expect((await decide("grace", refusedId, "deny")).json).toMatchObject({ status: "denied" });
    const afterNo = await tool(grace, "drive_create_folder", {
      title: "Drafts",
      parentId: board.id,
      approvalId: refusedId,
    });
    expect(afterNo.text).toBe("The person did not allow this save.");
    expect((await decide("grace", refusedId, "allow_once")).json).toMatchObject({ status: "denied" });

    const asked = await tool(grace, "drive_comment", { itemId: notes.id, body: "Looks good." });
    expect((await decide("grace", approvalIdIn(asked.text), "allow_always")).json).toMatchObject({
      status: "allowed",
    });
    expect((await tool(grace, "drive_comment", { itemId: notes.id, body: "Second thought." })).isError).toBe(false);
    expect((await tool(grace, "drive_create_folder", { title: "Drafts", parentId: board.id })).isError).toBe(false);
    const otherApp = await signIn("grace");
    expect((await tool(otherApp, "drive_create_folder", { title: "More", parentId: board.id })).isError).toBe(true);
  });

  it("turns markdown into a native document", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const created = await tool(grace, "drive_create", {
      title: "Pricing proposal",
      format: "document",
      content: "# Pricing\n\nNonprofits get **30%** off.\n\n- Monthly\n- Yearly",
      parentId: board.id,
    });
    expect(created.isError).toBe(false);
    const id = String(created.value?.id);
    const version = (await drive.call("grace", "GET", `/items/${id}/versions/1`)).json as {
      manifest: { kind: string; artifactKind: string; content: { mediaType: string } };
    };
    expect(version.manifest).toMatchObject({
      kind: "artifact",
      artifactKind: "document",
      content: { mediaType: "application/json" },
    });
    const read = await tool(grace, "drive_read", { itemId: id });
    expect(read.text).toContain("Pricing");
    expect(read.text).toContain("Nonprofits get");
  });

  it("publishes a page's document as markdown into one native document, and stops when people changed it", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const first = await tool(grace, "drive_publish_page", {
      title: "Pricing plan",
      folderId: board.id,
      tab: "document",
      markdown: "# Pricing plan\n\nNonprofits get 30% off.",
      label: "draft",
    });
    expect(first.isError).toBe(false);
    const document = first.value?.document as { id: string; version: number; link: string };
    expect(document).toMatchObject({ version: 1, link: `${testPublicUrl}/drive/i/${document.id}` });
    const pageId = String(first.value?.id);
    const pageVersion = (await drive.call("grace", "GET", `/items/${pageId}/versions/1`)).json as {
      manifest: { tabs: { document: { content: unknown }[] } };
    };
    expect(pageVersion.manifest.tabs.document[0]?.content).toEqual({
      type: "link",
      url: document.link,
      title: "Pricing plan",
    });
    const read = await tool(grace, "drive_read", { itemId: document.id });
    expect(read.text).toContain("Nonprofits get 30% off.");

    const second = await tool(grace, "drive_publish_page", {
      title: "Pricing plan",
      folderId: board.id,
      tab: "document",
      markdown: "# Pricing plan\n\nNonprofits get 40% off.",
    });
    expect(second.isError).toBe(false);
    expect(second.value?.document).toMatchObject({ id: document.id, version: 2 });
    expect(second.value?.unchanged).toBe(true);

    const same = await tool(grace, "drive_publish_page", {
      title: "Pricing plan",
      folderId: board.id,
      tab: "document",
      markdown: "# Pricing plan\n\nNonprofits get 40% off.",
    });
    expect(same.value?.document).toMatchObject({ id: document.id, version: 2 });

    const stored = (await drive.call("grace", "GET", `/items/${document.id}/versions/2`)).json as {
      manifest: Record<string, unknown>;
    };
    const edited = await drive.call("grace", "POST", `/items/${document.id}/versions`, {
      baseVersion: 2,
      manifest: stored.manifest,
    });
    expect(edited.status).toBeLessThan(300);

    const refused = await tool(grace, "drive_publish_page", {
      title: "Pricing plan",
      folderId: board.id,
      tab: "document",
      markdown: "# Pricing plan\n\nNonprofits get 50% off.",
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("documentVersion 3");

    const folded = await tool(grace, "drive_publish_page", {
      title: "Pricing plan",
      folderId: board.id,
      tab: "document",
      markdown: "# Pricing plan\n\nNonprofits get 50% off.",
      documentVersion: 3,
    });
    expect(folded.isError).toBe(false);
    expect(folded.value?.document).toMatchObject({ id: document.id, version: 4 });
    expect((await tool(grace, "drive_read", { itemId: document.id })).text).toContain("50% off");
  });

  it("keeps a table's column types when the page's document is published again", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const publish = (steps: string[]) =>
      tool(grace, "drive_publish_page", {
        title: "Launch plan",
        folderId: board.id,
        tab: "document",
        markdown: ["# Launch plan", "", "| # | Where | State | Links |", "| --- | --- | --- | --- |", ...steps].join(
          "\n",
        ),
      });
    const outlineOf = async (itemId: string) => String((await tool(grace, "drive_outline", { itemId })).value?.outline);
    const reports = "| 2 | Site | To do | |";
    const first = await publish(["| 1 | Site | To do | |", reports]);
    const document = first.value?.document as { id: string };
    const block = /\[(\w+)\] \| # \|/.exec(await outlineOf(document.id))?.[1] ?? "";
    const typed = await tool(grace, "drive_document_edit", {
      itemId: document.id,
      operations: [
        { type: "set_column", block, column: "Where", columnType: "option" },
        { type: "set_column", block, column: "State", columnType: "option", options: ["To do", "Done"] },
        { type: "set_column", block, column: "Links", columnType: "link" },
      ],
    });
    expect(typed.isError).toBe(false);
    const same = await publish(["| 1 | Site | To do | |", reports]);
    expect(same.value?.document).toMatchObject({ id: document.id, version: 2 });

    const moved = await publish([
      "| 1 | Site | Done | [#1](https://northwind.example.com/1) |",
      reports,
      "| 2b | API | To do | |",
    ]);
    expect(moved.isError).toBe(false);
    expect(moved.value?.document).toMatchObject({ id: document.id, version: 3 });
    expect(await outlineOf(document.id)).toContain(
      "Columns: 1 # (text) · 2 Where (option: Site, API) · 3 State (option: To do, Done) · 4 Links (link)",
    );
    const version = (await drive.call("grace", "GET", `/items/${document.id}/versions/3`)).json as {
      manifest: { content: { sha256: string } };
    };
    const file = await drive.download("grace", document.id, version.manifest.content.sha256);
    const saved = JSON.parse(new TextDecoder().decode(file.bytes)) as { blocks: DocumentBlock[] };
    const table = saved.blocks.map((entry) => entry.content).find(isDocumentTable);
    const chosen = (column: number) =>
      table?.rows.slice(1).map((row) => cellOptionId(documentCellContent(row.cells[column] ?? []))) ?? [];
    const [done, toDo, alsoToDo] = chosen(2);
    expect([done, toDo, ...chosen(1)].every(Boolean)).toBe(true);
    expect(alsoToDo).toBe(toDo);
    expect(done).not.toBe(toDo);
  });

  it("creates one document when two first publishes of a page's document race", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const publish = (share: string) =>
      tool(grace, "drive_publish_page", {
        title: "Discount plan",
        folderId: board.id,
        tab: "document",
        markdown: `# Discount plan\n\nSchools get ${share} off.`,
      });
    const [left, right] = await Promise.all([publish("10%"), publish("20%")]);
    expect(left.isError).toBe(false);
    expect(right.isError).toBe(false);
    const leftDocument = left.value?.document as { id: string };
    const rightDocument = right.value?.document as { id: string };
    expect(rightDocument.id).toBe(leftDocument.id);
    const listed = (await drive.call("grace", "GET", `/folders/${board.id}/children`)).json as { items: DriveItem[] };
    const named = listed.items.filter((item) => item.title === "Discount plan").map((item) => item.kind);
    expect(named.sort()).toEqual(["artifact", "page"]);
  });

  it("writes a note pinned to a spot of a design frame, with its category", async () => {
    await setAppWrites("allow");
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"css":"","start":null,"frames":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("grace", sha256, bytes);
    const design = (
      await drive.call("grace", "POST", "/items", {
        title: "Class page",
        parentId: board.id,
        manifest: {
          kind: "artifact",
          artifactKind: "design",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "class.polen-design.json" },
        },
      })
    ).json as DriveItem;
    const grace = await signIn("grace");
    const frame = {
      frame: "f_class4",
      point: { x: 0.9, y: 0.1 },
      element: {
        path: "0.2.1",
        selector: "button.create",
        label: "Create path",
        html: '<button class="create">Create path</button>',
      },
    };
    const written = await tool(grace, "drive_comment", {
      itemId: design.id,
      body: "Create path stays in the header.\nTeachers create a path before looking at students.",
      frame,
      note: true,
      category: "Decision",
    });
    expect(written.isError).toBe(false);
    const listed = (await drive.call("lin", "GET", `/items/${design.id}/comments`)).json as DriveCommentList;
    expect(listed.comments).toEqual([
      expect.objectContaining({ kind: "note", category: "Decision", frame, parentId: null }),
    ]);
    const read = await tool(grace, "drive_comments", { itemId: design.id });
    expect(read.value?.comments).toEqual([
      expect.objectContaining({ frame: "f_class4", spot: frame.point, element: frame.element }),
    ]);
    const reply = await tool(grace, "drive_comment", {
      itemId: design.id,
      body: "And a reply",
      parentId: listed.comments[0]?.id,
      note: true,
    });
    expect(reply.isError).toBe(true);
    const loose = await tool(grace, "drive_comment", { itemId: design.id, body: "A note with no frame", note: true });
    expect(loose.isError).toBe(true);
    expect(
      ((await drive.call("lin", "GET", `/items/${design.id}/comments`)).json as DriveCommentList).comments,
    ).toHaveLength(1);
  });

  it("reads the second a person commented on a video file, answers them and comments on a second", async () => {
    await setAppWrites("allow");
    const bytes = new TextEncoder().encode("not really a film");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("grace", sha256, bytes);
    const film = (
      await drive.call("grace", "POST", "/items", {
        title: "Our year",
        parentId: null,
        manifest: {
          kind: "file",
          blob: { sha256, size: bytes.byteLength, mediaType: "video/mp4", name: "our-year.mp4" },
        },
      })
    ).json as DriveItem;
    await drive.call("grace", "POST", `/items/${film.id}/comments`, {
      body: "Slower here",
      film: {
        at: 42.5,
        mark: [
          [
            [0.2, 0.3],
            [0.4, 0.5],
          ],
        ],
      },
    });
    const grace = await signIn("grace");
    const read = async () =>
      (await tool(grace, "drive_comments", { itemId: film.id })).value as {
        comments: { id: string; parentId: string | null; body: string; video?: unknown }[];
      };
    const asked = (await read()).comments[0];
    expect(asked).toMatchObject({
      body: "Slower here",
      video: { at: 42.5, drawnOver: "x 20% to 40%, y 30% to 50% of the canvas" },
    });
    const answered = await tool(grace, "drive_comment", {
      itemId: film.id,
      body: "Slowed it down",
      parentId: asked?.id,
    });
    expect(answered.isError).toBe(false);
    const pinned = await tool(grace, "drive_comment", { itemId: film.id, body: "New ending", video: { at: 200 } });
    expect(pinned.isError).toBe(false);
    const after = (await read()).comments;
    expect(after.find((entry) => entry.body === "Slowed it down")).toMatchObject({ parentId: asked?.id });
    expect(after.find((entry) => entry.body === "New ending")?.video).toEqual({ at: 200 });
  });

  it("saves a new version on top of the version the app read, never over a newer one", async () => {
    await setAppWrites("allow");
    const grace = await signIn("grace");
    const saved = await tool(grace, "drive_save_version", {
      itemId: notes.id,
      baseVersion: 1,
      content: "# Launch\nShip on Tuesday.",
    });
    expect(saved.value).toMatchObject({ version: 2 });
    const stale = await tool(grace, "drive_save_version", { itemId: notes.id, baseVersion: 1, content: "# Old" });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("newer version");
    const read = await tool(grace, "drive_read", { itemId: notes.id });
    expect(String(read.value?.text)).toContain("Tuesday");
    await setAppWrites("ask");
  });

  it("never saves past the person's own access, whatever the company allows", async () => {
    await setAppWrites("allow");
    const lin = await signIn("lin");
    const viewer = await tool(lin, "drive_create", { title: "Mine", format: "text", content: "x", parentId: board.id });
    expect(viewer.isError).toBe(true);
    expect(viewer.text).toBe("You cannot do this on that item.");
    expect((await tool(lin, "drive_save_version", { itemId: notes.id, baseVersion: 2, content: "x" })).isError).toBe(
      true,
    );
    await setAppWrites("ask");
  });

  it("follows the company: no saving at all, or a connection that may only read", async () => {
    await setAppWrites("deny");
    const grace = await signIn("grace");
    const denied = await tool(grace, "drive_create_folder", { title: "Blocked", parentId: board.id });
    expect(denied.text).toBe("The company does not let other AI tools save to the Drive.");
    await setAppWrites("allow");
    const reader = await signIn("grace", "drive:read offline_access");
    const readOnly = await tool(reader, "drive_create_folder", { title: "Blocked", parentId: board.id });
    expect(readOnly.isError).toBe(true);
    await setAppWrites("ask");
    expect(await titlesIn(board.id)).not.toContain("Blocked");
  });

  it("records who allowed what, and saves the AI's versions as made by the app", async () => {
    const actions = await drive.database.query<{ action: string }>(
      "SELECT action FROM audit_events WHERE action LIKE 'app.%' ORDER BY seq",
    );
    expect(actions.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(["app.write_allowed", "app.write_denied", "app.always_allowed"]),
    );
    const version = await drive.database.query<{ made_by: string; made_by_model: string | null }>(
      "SELECT made_by, made_by_model FROM versions WHERE item_id = $1 AND number = 2",
      [notes.id],
    );
    expect(version.rows[0]).toEqual({ made_by: "ai", made_by_model: "Claude Code" });
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});

describe("publishing a page from another AI tool", () => {
  it("asks first, then publishes the page by title and moves its status through the same gate", async () => {
    await setAppWrites("ask");
    const grace = await signIn("grace");
    const args = {
      title: "Board pricing",
      folderId: board.id,
      tab: "document",
      html: "<h1>Pricing for the board</h1>",
    };
    const asked = await tool(grace, "drive_publish_page", args);
    expect(asked.isError).toBe(true);
    expect(asked.text).toContain(`${testPublicUrl}/gateway/drive/approvals/`);
    expect(await titlesIn(board.id)).not.toContain("Board pricing");
    const approvalId = approvalIdIn(asked.text);
    expect((await decide("grace", approvalId, "allow_always")).json).toMatchObject({ ok: true });
    const published = (await tool(grace, "drive_publish_page", { ...args, approvalId })).value as Record<
      string,
      unknown
    >;
    expect(published).toMatchObject({ kind: "page", created: true, tabVersion: 1, status: "draft" });
    expect(published.tabLink).toBe(`${testPublicUrl}/drive/i/${String(published.id)}?tab=document`);
    const plan = (
      await tool(grace, "drive_publish_page", {
        title: "board pricing",
        folderId: board.id,
        tab: "plan",
        html: "<p>Plan</p>",
        label: "in-review",
      })
    ).value as Record<string, unknown>;
    expect(plan).toMatchObject({
      id: published.id,
      created: false,
      tab: "plan",
      status: "in-review",
      statusMoved: true,
    });
    const version = await drive.database.query<{ made_by: string; made_by_model: string | null }>(
      "SELECT made_by, made_by_model FROM versions WHERE item_id = $1 ORDER BY number",
      [String(published.id)],
    );
    expect(version.rows.map((row) => row.made_by)).toEqual(["ai", "ai"]);
    const decided = (await tool(grace, "drive_set_status", { itemId: String(published.id), label: "decided-option-b" }))
      .value as Record<string, unknown>;
    expect(decided).toMatchObject({ moved: true, status: "decided", statusLabel: "decided-option-b" });
    const back = (await tool(grace, "drive_set_status", { itemId: String(published.id), label: "draft" })).value;
    expect(back).toMatchObject({ moved: false, status: "decided" });
  });

  it("refuses a viewer and content that breaks the page rules, even when the company allows saving", async () => {
    await setAppWrites("allow");
    const lin = await signIn("lin");
    const viewer = await tool(lin, "drive_publish_page", {
      title: "Lin page",
      folderId: board.id,
      tab: "document",
      html: "<p>x</p>",
    });
    expect(viewer.isError).toBe(true);
    const grace = await signIn("grace");
    const both = await tool(grace, "drive_publish_page", {
      title: "Mixed",
      folderId: board.id,
      tab: "screens",
      html: "<p>x</p>",
      link: { url: "https://screens.northwind.example.com/1", title: "Screens" },
    });
    expect(both.isError).toBe(true);
    expect(await titlesIn(board.id)).not.toContain("Mixed");
    await setAppWrites("ask");
  });
});
