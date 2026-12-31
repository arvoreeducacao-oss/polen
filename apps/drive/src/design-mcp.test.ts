import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { Design, driveAppInternalAuthorizePath, type DriveCommentList, type DriveVersionSummary } from "@polen/shared";
import { writeLiveRoom } from "@polen/shared/live-room";
import type { RenderRequest, ScreenRenderer } from "./screen-render.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace";

const renders: RenderRequest[] = [];
const renderer: ScreenRenderer = {
  render: async (request) => {
    renders.push(request);
    return {
      png: new TextEncoder().encode(`png ${request.width}x${request.height}`),
      thumb: new TextEncoder().encode("thumb"),
      fontsMissing: [],
    };
  },
  thumbnail: async () => new TextEncoder().encode("thumb"),
  inspect: async () => ({}),
  close: async () => {},
};

let drive: TestDrive;
let rpcId = 0;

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
  const json = (await response.json()) as {
    result?: { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
  };
  const text = json.result?.content[0]?.text ?? "";
  return {
    isError: json.result?.isError === true,
    text,
    content: json.result?.content ?? [],
    value: json.result?.isError ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

async function currentDesign(itemId: string, version: number, who: Who = "ada"): Promise<Design> {
  const read = await drive.call(who, "GET", `/items/${itemId}/versions/${version}`);
  const manifest = (read.json as { manifest: { content: { sha256: string } } }).manifest;
  const blob = await drive.download(who, itemId, manifest.content.sha256);
  return Design.parse(JSON.parse(new TextDecoder().decode(blob.bytes)));
}

async function setPolicy(aiReadsDrive: boolean) {
  await drive.call("ada", "PUT", "/admin/policy", {
    sharing: "editors",
    teamFolders: "admins",
    trashDays: 30,
    offlineCopyDays: 30,
    aiReadsDrive,
    appWrites: "allow",
  });
}

const signUp = {
  css: ".moss-frame{font-family:Inter}",
  frames: [
    { name: "Class list", device: "desktop", section: "Classes", route: "/classes", html: "<h1>Classes</h1>" },
    { name: "Class", device: "desktop", section: "Classes", route: "/classes/:id", html: "<h1>Class 5A</h1>" },
  ],
};

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"], { renderer });
  for (const who of ["ada", "grace"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await setPolicy(true);
});

afterAll(async () => {
  await drive.close();
});

describe("design tools on the Drive", () => {
  it("creates a design, lists its frames and shows the html of the frames asked for", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes", design: signUp });
    expect(created.isError).toBe(false);
    const itemId = String(created.value?.id);
    expect(created.value).toMatchObject({ kind: "artifact", title: "Classes", version: 1 });

    const outline = await tool(ada, "drive_design_read", { itemId });
    const text = String(outline.value?.design);
    expect(text).toContain("#1 · f_");
    expect(text).toContain('"Class list" · section Classes · route /classes · desktop 1440 x 900');
    expect(text).not.toContain("<h1>");

    const frames = await tool(ada, "drive_design_read", { itemId, frames: ["#2"] });
    expect(String(frames.value?.design)).toContain("<h1>Class 5A</h1>");
    expect(String(frames.value?.design)).not.toContain("<h1>Classes</h1>");

    const missing = await tool(ada, "drive_design_read", { itemId, frames: ["Nowhere"] });
    expect(missing).toMatchObject({ isError: true, text: "No frame is named Nowhere." });
  });

  it("edits a design on top of the version read, and the version lists the frames it changed", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes edit", design: signUp });
    const itemId = String(created.value?.id);
    const edited = await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [
        { op: "update_frame", frame: "#2", html: "<h1>Class 5B</h1>" },
        { op: "add_frame", name: "New path", device: "desktop", section: "Classes", html: "<h1>Create a path</h1>" },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(edited.value).toMatchObject({ version: 2 });

    const design = await currentDesign(itemId, 2);
    expect(design.frames.map((frame) => [frame.name, frame.html])).toEqual([
      ["Class list", "<h1>Classes</h1>"],
      ["Class", "<h1>Class 5B</h1>"],
      ["New path", "<h1>Create a path</h1>"],
    ]);
    const versions = await drive.call("ada", "GET", `/items/${itemId}/versions`);
    const latest = (versions.json as { versions: DriveVersionSummary[] }).versions.find((entry) => entry.number === 2);
    expect(latest?.frames?.map((frame) => [frame.name, frame.change])).toEqual([
      ["Class", "changed"],
      ["New path", "added"],
    ]);

    const stale = await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [{ op: "delete_frame", frame: "#1" }],
    });
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("Someone saved a newer version first");

    const wrong = await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 2,
      operations: [{ op: "update_frame", frame: "#9", html: "<p>x</p>" }],
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toMatch(/^Op 1 \(update_frame\): /);
  });

  it("resolves the comments on a frame when an edit deletes the frame, and leaves notes and other frames alone", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes cleanup", design: signUp });
    const itemId = String(created.value?.id);
    const [kept, deleted] = (await currentDesign(itemId, 1)).frames;
    const point = { x: 0.5, y: 0.5 };
    const post = async (payload: Record<string, unknown>) =>
      String(((await drive.call("ada", "POST", `/items/${itemId}/comments`, payload)).json as { id: string }).id);
    const onDeleted = await post({ body: "The title is cut.", frame: { frame: deleted?.id, point } });
    const noteOnDeleted = await post({
      body: "Kept the class name short.",
      frame: { frame: deleted?.id, point },
      kind: "note",
      category: "Decision",
    });
    const onKept = await post({ body: "Add a search.", frame: { frame: kept?.id, point } });

    const edited = await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [{ op: "delete_frame", frame: "#2" }],
    });
    expect(edited.isError).toBe(false);

    const listed = (await drive.call("ada", "GET", `/items/${itemId}/comments`)).json as DriveCommentList;
    const resolvedOf = (id: string) => listed.comments.find((comment) => comment.id === id)?.resolved ?? null;
    expect(resolvedOf(onDeleted)).toMatchObject({ by: { id: await drive.personId("ada") } });
    expect(resolvedOf(noteOnDeleted)).toBeNull();
    expect(resolvedOf(onKept)).toBeNull();
  });

  it("resolves the comments on a frame that a restored version leaves out", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes restore", design: signUp });
    const itemId = String(created.value?.id);
    await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [{ op: "add_frame", name: "New path", device: "desktop", html: "<h1>Create a path</h1>" }],
    });
    const added = (await currentDesign(itemId, 2)).frames.find((frame) => frame.name === "New path");
    const posted = await drive.call("ada", "POST", `/items/${itemId}/comments`, {
      body: "Where does this button go?",
      frame: { frame: added?.id, point: { x: 0.5, y: 0.5 } },
    });
    const commentId = (posted.json as { id: string }).id;

    const restored = await drive.call("ada", "POST", `/items/${itemId}/versions/1/restore`, { baseVersion: 2 });
    expect(restored.status).toBe(201);

    const versions = await drive.call("ada", "GET", `/items/${itemId}/versions`);
    const latest = (versions.json as { versions: DriveVersionSummary[] }).versions.find((entry) => entry.number === 3);
    expect(latest?.frames?.map((frame) => [frame.name, frame.change])).toEqual([["New path", "removed"]]);
    const listed = (await drive.call("ada", "GET", `/items/${itemId}/comments`)).json as DriveCommentList;
    expect(listed.comments.find((comment) => comment.id === commentId)?.resolved).toMatchObject({
      by: { id: await drive.personId("ada") },
    });
  });

  it("draws one frame at its size with the design css and fonts, and says which images it left out", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", {
      title: "Classes picture",
      design: {
        css: ".moss-frame{font-family:Geist}",
        frames: [
          { name: "Class list", device: "desktop", html: "<h1>Classes</h1>" },
          {
            name: "Phone",
            device: "phone",
            html: '<img src="moss-file:file_0123456789abcdef" alt="Logo"><script>alert(1)</script>',
          },
        ],
      },
    });
    const itemId = String(created.value?.id);
    renders.length = 0;

    const shot = await tool(ada, "drive_design_screenshot", { itemId, frame: "Phone" });
    expect(shot.isError).toBe(false);
    expect(shot.text).toContain('\\"Phone\\" · 375 x 812');
    const image = shot.content.find((part) => part.type === "image");
    expect(Buffer.from(String(image?.data), "base64").toString()).toBe("png 375x812");
    expect(shot.content.at(-1)?.text).toContain('"imagesNotShown":1');

    const drawn = renders[0];
    expect(drawn).toMatchObject({ width: 375, height: 812 });
    expect(drawn?.html).toContain("script-src 'none'");
    expect(drawn?.html).toContain('@font-face{font-family:"Geist"');
    expect(drawn?.html).toContain(".moss-frame{font-family:Geist}");
    expect(drawn?.html).toContain('<img src="data:," alt="Logo">');

    const tall = await tool(ada, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [
        { op: "add_frame", name: "Long page", device: "custom", width: 1440, height: 6000, html: "<p>x</p>" },
      ],
    });
    expect(tall.isError).toBe(false);
    renders.length = 0;
    const tooTall = await tool(ada, "drive_design_screenshot", { itemId, frame: "Long page" });
    expect(tooTall.content.at(-1)?.text).toContain("No picture: the Drive draws frames up to 4000px wide");
    expect(renders).toHaveLength(0);

    const missing = await tool(ada, "drive_design_screenshot", { itemId, frame: "#9" });
    expect(missing).toMatchObject({ isError: true, text: "No frame is named #9." });
  });

  it("stores an image once, shows it in the frames that use it and keeps it through later edits", async () => {
    const ada = await signIn("ada");
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ).toString("base64");
    for (const withRoom of [false, true]) {
      const created = await tool(ada, "drive_design_create", { title: "Classes photos", design: signUp });
      const itemId = String(created.value?.id);
      if (withRoom) {
        const doc = new Y.Doc();
        writeLiveRoom(doc, "design", await currentDesign(itemId, 1));
        await drive.database.query(
          "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
          [itemId, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), 1],
        );
      }
      const added = await tool(ada, "drive_add_image", {
        itemId,
        name: "today.png",
        mediaType: "image/png",
        data: png,
      });
      expect(added.isError).toBe(false);
      const fileId = String(added.value?.fileId);
      expect(String(added.value?.place)).toContain(`moss-file:${fileId}`);
      const html = `<img src="moss-file:${fileId}" alt="Today">`;
      const edited = await tool(ada, "drive_design_edit", {
        itemId,
        baseVersion: (added.value?.item as { version: number }).version,
        operations: [
          { op: "update_frame", frame: "#1", html },
          { op: "update_frame", frame: "#2", html },
        ],
      });
      expect(edited.isError).toBe(false);
      const version = (edited.value as { version: number }).version;
      const read = await drive.call("ada", "GET", `/items/${itemId}/versions/${version}`);
      const manifest = (read.json as { manifest: { files?: { id: string }[] } }).manifest;
      expect(manifest.files?.map((file) => file.id)).toEqual([fileId]);

      renders.length = 0;
      const shot = await tool(ada, "drive_design_screenshot", { itemId, frame: "#2" });
      expect(shot.text).not.toContain("imagesNotShown");
      expect(shot.content.some((part) => part.text?.includes("imagesNotShown"))).toBe(false);
      expect(renders[0]?.html).toContain(`<img src="data:image/png;base64,${png}" alt="Today">`);
    }
  });

  it("tells the assistant which sections the canvas moved, so its next places are right", async () => {
    const ada = await signIn("ada");
    const phone = (name: string, section: string, y: number) => ({ name, section, html: `<p>${name}</p>`, x: 0, y });
    const created = await tool(ada, "drive_design_create", {
      title: "Reader",
      design: { css: "", frames: [phone("Text", "One", 0), phone("Audio today", "Two", 1572)] },
    });
    const itemId = String(created.value?.id);
    const edit = (baseVersion: number, operation: object) =>
      tool(ada, "drive_design_edit", { itemId, baseVersion, operations: [operation] });

    const grown = await edit(1, { op: "add_frame", ...phone("Text today", "One", 892) });
    expect(grown.value).toMatchObject({
      version: 2,
      moved: { sections: [{ section: "Two", from: { x: 0, y: 1572 }, to: { x: 0, y: 2464 } }], frames: [] },
    });
    const quiet = await edit(2, { op: "move_frame", frame: "Audio today", x: 0, y: 2500 });
    expect(quiet.value).toMatchObject({ version: 3 });
    expect(quiet.value).not.toHaveProperty("moved");
  });

  it("refuses an edit from someone who can only view the design", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes viewer", design: signUp });
    const itemId = String(created.value?.id);
    await drive.call("ada", "PUT", `/items/${itemId}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    const grace = await signIn("grace");
    const read = await tool(grace, "drive_design_read", { itemId });
    expect(read.isError).toBe(false);
    const refused = await tool(grace, "drive_design_edit", {
      itemId,
      baseVersion: 1,
      operations: [{ op: "delete_frame", frame: "#1" }],
    });
    expect(refused).toMatchObject({ isError: true, text: "You cannot do this on that item." });
  });

  it("copies frames from a design the person can read, with their images, components, links and notes", async () => {
    const ada = await signIn("ada");
    const grace = await signIn("grace");
    const source = await tool(ada, "drive_design_create", {
      title: "Family access",
      design: {
        css: ":root{--ink:#0a0}.card{padding:16px}",
        components: [{ name: "Chip", html: '<span class="chip"><i data-slot="label">Chip</i></span>' }],
        frames: [
          {
            name: "Family list",
            section: "Family",
            route: "/family",
            html: '<a class="card" data-link="Family detail">Open</a><span data-component="Chip"><i data-slot="label">New</i></span>',
          },
          { name: "Family detail", section: "Family", html: '<button data-link="Settings">Settings</button>' },
          { name: "Settings", html: "<p>Settings</p>" },
        ],
      },
    });
    const sourceId = String(source.value?.id);
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const image = await tool(ada, "drive_add_image", {
      itemId: sourceId,
      name: "kid.png",
      mediaType: "image/png",
      data: png,
    });
    const fileId = String(image.value?.fileId);
    const withImage = await tool(ada, "drive_design_edit", {
      itemId: sourceId,
      baseVersion: (image.value?.item as { version: number }).version,
      operations: [
        {
          op: "replace_in_frame",
          frame: "#2",
          find: "Settings</button>",
          replace: `Settings</button><img src="moss-file:${fileId}" alt="">`,
        },
      ],
    });
    expect(withImage.isError).toBe(false);
    const sourceDesign = await currentDesign(sourceId, (withImage.value as { version: number }).version);
    const [list, detail] = sourceDesign.frames;
    await drive.call("ada", "POST", `/items/${sourceId}/comments`, {
      body: "Families see only their own kids.",
      frame: { frame: detail?.id, point: { x: 0.25, y: 0.5 } },
      kind: "note",
      category: "Decision",
    });

    const target = await tool(grace, "drive_design_create", { title: "Vision 2027", design: signUp });
    const targetId = String(target.value?.id);
    const denied = await tool(grace, "drive_design_copy_frames", {
      itemId: targetId,
      baseVersion: 1,
      sourceItemId: sourceId,
      section: "Family",
    });
    expect(denied.isError).toBe(true);
    expect((await currentDesign(targetId, 1, "grace")).frames).toHaveLength(2);

    await drive.call("ada", "PUT", `/items/${sourceId}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    const refusedEdit = await tool(grace, "drive_design_copy_frames", {
      itemId: sourceId,
      baseVersion: 3,
      sourceItemId: targetId,
    });
    expect(refusedEdit.isError).toBe(true);

    const copied = await tool(grace, "drive_design_copy_frames", {
      itemId: targetId,
      baseVersion: 1,
      sourceItemId: sourceId,
      section: "Family",
    });
    expect(copied.isError).toBe(false);
    expect(copied.value).toMatchObject({
      item: { version: 2 },
      components: { added: ["Chip"], reused: [], keptTarget: [] },
      imagesCopied: 1,
      notesCopied: 1,
    });
    const frames = copied.value?.frames as { from: string; to: string }[];
    expect(frames.map((frame) => frame.from)).toEqual([
      `#1 ${list?.id} "Family list"`,
      `#2 ${detail?.id} "Family detail"`,
    ]);
    expect(copied.value?.linksToFramesNotCopied).toHaveLength(1);

    const merged = await currentDesign(targetId, 2, "grace");
    expect(merged.frames.map((frame) => frame.name)).toEqual(["Class list", "Class", "Family list", "Family detail"]);
    const [, , newList, newDetail] = merged.frames;
    expect(newList?.html).toContain(`data-link="${newDetail?.id}"`);
    expect(newList?.html).toMatch(/^<div data-polen-scope="d[0-9a-z]+" style="position:absolute;inset:0">/);
    expect(newDetail?.html).toContain(`moss-file:${fileId}`);
    expect(merged.css).toContain(".moss-frame{font-family:Inter}");
    expect(merged.css).toMatch(/\[data-polen-scope="d[0-9a-z]+"\]\{--ink:#0a0\}/);
    const read = await drive.call("grace", "GET", `/items/${targetId}/versions/2`);
    expect((read.json as { manifest: { files?: { id: string }[] } }).manifest.files?.map((file) => file.id)).toEqual([
      fileId,
    ]);
    const notes = (await drive.call("grace", "GET", `/items/${targetId}/comments`)).json as DriveCommentList;
    expect(notes.comments.map((comment) => [comment.body, comment.kind, comment.frame?.frame])).toEqual([
      ["Families see only their own kids.", "note", newDetail?.id],
    ]);
  });

  it("copies frames with their images into a design that people have open", async () => {
    const ada = await signIn("ada");
    const source = await tool(ada, "drive_design_create", { title: "Family open", design: signUp });
    const sourceId = String(source.value?.id);
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const image = await tool(ada, "drive_add_image", {
      itemId: sourceId,
      name: "kid.png",
      mediaType: "image/png",
      data: png,
    });
    const fileId = String(image.value?.fileId);
    await tool(ada, "drive_design_edit", {
      itemId: sourceId,
      baseVersion: 2,
      operations: [{ op: "update_frame", frame: "#1", html: `<img src="moss-file:${fileId}" alt="">` }],
    });
    const target = await tool(ada, "drive_design_create", {
      title: "Family open target",
      design: { ...signUp, css: "" },
    });
    const targetId = String(target.value?.id);
    const doc = new Y.Doc();
    writeLiveRoom(doc, "design", await currentDesign(targetId, 1));
    await drive.database.query(
      "INSERT INTO document_rooms (item_id, identity, state, base_version) VALUES ($1, $2, $3, $4)",
      [targetId, randomBytes(12).toString("base64url"), Y.encodeStateAsUpdate(doc), 1],
    );
    const copied = await tool(ada, "drive_design_copy_frames", {
      itemId: targetId,
      baseVersion: 1,
      sourceItemId: sourceId,
      frames: ["#1"],
      targetSection: "",
    });
    expect(copied.isError).toBe(false);
    expect(copied.value).toMatchObject({ imagesCopied: 1 });
    const files = (await drive.call("ada", "GET", `/items/${targetId}/room-files`)).json as { files: { id: string }[] };
    expect(files.files.map((file) => file.id)).toEqual([fileId]);
  });

  it("reads no design while the company has AI reading of the Drive turned off", async () => {
    const ada = await signIn("ada");
    const created = await tool(ada, "drive_design_create", { title: "Classes closed", design: signUp });
    const itemId = String(created.value?.id);
    await setPolicy(false);
    try {
      const read = await tool(ada, "drive_design_read", { itemId });
      expect(read).toMatchObject({ isError: true, text: "The company turned off AI reading of the Drive." });
      const edit = await tool(ada, "drive_design_edit", {
        itemId,
        baseVersion: 1,
        operations: [{ op: "delete_frame", frame: "#1" }],
      });
      expect(edit).toMatchObject({ isError: true, text: "The company turned off AI reading of the Drive." });
    } finally {
      await setPolicy(true);
    }
  });
});
