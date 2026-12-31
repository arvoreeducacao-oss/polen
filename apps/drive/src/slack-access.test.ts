import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DriveSlackAccessAnswer,
  driveSlackAccessPath,
  driveSlackGrantPath,
  maxSlackPreviewSummaryChars,
  type DriveItem,
  type DrivePagePublished,
} from "@polen/shared";
import { documentJsonFromMarkdown } from "./meeting-content.ts";
import { previewSummary } from "./slack-access.ts";
import { blobRefOf, openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let plan: DriveItem;

const email = (who: string) => `${who}@northwind.example.com`;
const html = new TextEncoder().encode("<html>launch plan</html>");

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rui"]);
  for (const who of ["ada", "grace", "lin", "rui"]) await drive.personId(who);
  const content = blobRefOf(html, "index.html", "text/html");
  await drive.upload("ada", content.sha256, html);
  plan = (
    await drive.call("ada", "POST", "/items", {
      title: "Launch plan",
      parentId: null,
      manifest: { kind: "artifact", artifactKind: "html", language: null, content },
    })
  ).json as DriveItem;
  await drive.call("ada", "PUT", `/items/${plan.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("Slack link access", () => {
  it("lists the channel members who cannot open the item, leaving out the sharer and unknown people", async () => {
    const answer = await drive.fromOrg(driveSlackAccessPath, {
      itemId: plan.id,
      sharerEmail: email("ada"),
      memberEmails: [email("ada"), email("grace"), email("lin"), email("rui"), "nobody@northwind.example.com"],
    });
    expect(answer.status).toBe(200);
    expect(answer.json).toMatchObject({ found: true, title: "Launch plan", mayShare: true });
    expect((answer.json.missing as { email: string }[]).map((person) => person.email).sort()).toEqual([
      email("lin"),
      email("rui"),
    ]);
  });

  it("says the item is not found when the sharer cannot open it", async () => {
    const answer = await drive.fromOrg(driveSlackAccessPath, {
      itemId: plan.id,
      sharerEmail: email("lin"),
      memberEmails: [email("rui")],
    });
    expect(answer.json).toEqual({ found: false });
  });

  it("tells a viewer they cannot share, and refuses their grant", async () => {
    const check = await drive.fromOrg(driveSlackAccessPath, {
      itemId: plan.id,
      sharerEmail: email("grace"),
      memberEmails: [email("lin")],
    });
    expect(check.json).toMatchObject({ found: true, mayShare: false });
    const grant = await drive.fromOrg(driveSlackGrantPath, {
      itemId: plan.id,
      sharerEmail: email("grace"),
      memberEmails: [email("lin")],
    });
    expect(grant.json).toEqual({ ok: false, error: "forbidden" });
    expect((await drive.call("lin", "GET", `/items/${plan.id}`)).status).toBe(404);
  });

  it("gives read access to the members who were missing, as the sharer", async () => {
    const grant = await drive.fromOrg(driveSlackGrantPath, {
      itemId: plan.id,
      sharerEmail: email("ada"),
      memberEmails: [email("grace"), email("lin"), email("rui")],
    });
    expect(grant.json).toEqual({ ok: true, title: "Launch plan", granted: 2 });
    expect((await drive.call("lin", "GET", `/items/${plan.id}`)).json).toMatchObject({ access: { role: "viewer" } });
    expect((await drive.call("grace", "GET", `/items/${plan.id}`)).json).toMatchObject({ access: { role: "viewer" } });
    const audit = await drive.database.query<{ device_id: string }>(
      "SELECT device_id FROM audit_events WHERE action = 'item.shared' AND item_id = $1",
      [plan.id],
    );
    expect(audit.rows.map((row) => row.device_id)).toContain("service:slack");
  });

  it("gives the chosen role only to the members who could not open the item", async () => {
    const content = blobRefOf(html, "index.html", "text/html");
    const brief = (
      await drive.call("ada", "POST", "/items", {
        title: "Launch brief",
        parentId: null,
        manifest: { kind: "artifact", artifactKind: "html", language: null, content },
      })
    ).json as DriveItem;
    await drive.call("ada", "PUT", `/items/${brief.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("grace") },
      role: "viewer",
    });
    const grant = await drive.fromOrg(driveSlackGrantPath, {
      itemId: brief.id,
      sharerEmail: email("ada"),
      memberEmails: [email("grace"), email("lin")],
      role: "editor",
    });
    expect(grant.json).toEqual({ ok: true, title: "Launch brief", granted: 1 });
    expect((await drive.call("lin", "GET", `/items/${brief.id}`)).json).toMatchObject({ access: { role: "editor" } });
    expect((await drive.call("grace", "GET", `/items/${brief.id}`)).json).toMatchObject({ access: { role: "viewer" } });
    const refused = await drive.fromOrg(driveSlackGrantPath, {
      itemId: brief.id,
      sharerEmail: email("ada"),
      memberEmails: [email("rui")],
      role: "owner",
    });
    expect(refused.status).toBe(400);
  });

  it("counts access that comes from a group on a parent folder", async () => {
    await drive.database.query("INSERT INTO groups (id, name) VALUES ('group_ops_01', 'Ops')");
    await drive.database.query("INSERT INTO group_members (group_id, person_id) VALUES ('group_ops_01', $1)", [
      await drive.personId("rui"),
    ]);
    const folder = (await drive.call("ada", "POST", "/folders", { title: "Ops", parentId: null })).json as DriveItem;
    const content = blobRefOf(html, "index.html", "text/html");
    const inside = (
      await drive.call("ada", "POST", "/items", {
        title: "Runbook",
        parentId: folder.id,
        manifest: { kind: "artifact", artifactKind: "html", language: null, content },
      })
    ).json as DriveItem;
    await drive.call("ada", "PUT", `/items/${folder.id}/grants`, {
      principal: { kind: "group", id: "group_ops_01" },
      role: "viewer",
    });
    const answer = await drive.fromOrg(driveSlackAccessPath, {
      itemId: inside.id,
      sharerEmail: email("ada"),
      memberEmails: [email("rui"), email("lin")],
    });
    expect((answer.json.missing as { email: string }[]).map((person) => person.email)).toEqual([email("lin")]);
  });

  it("accepts only calls signed as the organization service", async () => {
    const payload = { itemId: plan.id, sharerEmail: email("ada"), memberEmails: [] };
    expect((await drive.fromGateway(driveSlackAccessPath, payload)).status).toBe(401);
    expect((await drive.fromOrg(driveSlackAccessPath, payload, { kind: "service", name: "gateway" })).status).toBe(401);
    expect((await drive.fromOrg(driveSlackAccessPath, { itemId: "../x", sharerEmail: "x" })).status).toBe(400);
  });
});

describe("Slack link preview", () => {
  async function folder(title: string, parentId: string | null): Promise<DriveItem> {
    return (await drive.call("ada", "POST", "/folders", { title, parentId })).json as DriveItem;
  }

  async function page(title: string, folderId: string | null, body: Record<string, unknown>): Promise<DriveItem> {
    const published = await drive.call("ada", "POST", "/pages/publish", { folderId, tab: "document", title, ...body });
    return (published.json as unknown as DrivePagePublished).item;
  }

  async function viewer(itemId: string, who: string) {
    await drive.call("ada", "PUT", `/items/${itemId}/grants`, {
      principal: { kind: "person", id: await drive.personId(who) },
      role: "viewer",
    });
  }

  async function ask(itemId: string, memberEmails: string[]) {
    return (await drive.fromOrg(driveSlackAccessPath, { itemId, sharerEmail: email("ada"), memberEmails })).json;
  }

  const launchHtml =
    "<h1>Launch notes</h1><!-- <p>Draft note.</p> --><template><p>Hidden.</p></template><p>Everything the team needs to ship the first release.</p><p>Asked by: Ada</p><h2>Scope</h2><p>Web only.</p>";

  it("gives the folder, the status and a sentence when everyone in the channel can open the item", async () => {
    const company = await folder("Northwind", null);
    const launch = await folder("Launch", company.id);
    const notes = await page("Launch notes", launch.id, { html: launchHtml });
    await viewer(company.id, "grace");
    expect(await ask(notes.id, [email("grace")])).toMatchObject({
      found: true,
      everyoneCanOpen: true,
      status: "draft",
      path: ["Northwind", "Launch"],
      summary: "Everything the team needs to ship the first release.",
    });
  });

  async function nativeDocument(title: string, parentId: string | null, markdown: string): Promise<DriveItem> {
    const bytes = new TextEncoder().encode(documentJsonFromMarkdown(markdown));
    const content = blobRefOf(bytes, "document.json", "application/json");
    await drive.upload("ada", content.sha256, bytes);
    return (
      await drive.call("ada", "POST", "/items", {
        title,
        parentId,
        manifest: { kind: "artifact", artifactKind: "document", language: null, content },
      })
    ).json as DriveItem;
  }

  it("takes the sentence from the native document the page's document tab links to", async () => {
    const company = await folder("Northwind roadmap", null);
    const doc = await nativeDocument(
      "Roadmap notes",
      company.id,
      "# Roadmap notes\n\nThe app ships offline reading to every school this term.\n\nAsked by: Ada · 18/12\n\n## The problem\n\nSchools lose signal.",
    );
    const notes = await page("Roadmap notes", company.id, {
      link: { url: `${testPublicUrl}/drive/i/${doc.id}`, title: "Roadmap notes" },
    });
    await drive.call("ada", "POST", "/pages/publish", {
      folderId: company.id,
      tab: "screens",
      title: "Roadmap notes",
      link: { url: "https://design.northwind.example.com/roadmap", title: "Roadmap screens" },
    });
    await viewer(company.id, "grace");
    const answer = await ask(notes.id, [email("grace")]);
    expect(answer).toMatchObject({
      everyoneCanOpen: true,
      summary: "The app ships offline reading to every school this term.",
    });
  });

  it("counts the page's linked document, and gives read access to the page and the document together", async () => {
    const pages = await folder("Northwind pages", null);
    const drafts = await folder("Northwind drafts", null);
    const doc = await nativeDocument("Hiring notes", drafts.id, "# Hiring notes\n\nWe open two roles in March.");
    const notes = await page("Hiring notes", pages.id, {
      link: { url: `${testPublicUrl}/drive/i/${doc.id}`, title: "Hiring notes" },
    });
    await viewer(pages.id, "grace");
    const answer = await ask(notes.id, [email("grace"), email("lin")]);
    expect(answer).toMatchObject({ everyoneCanOpen: false, mayShare: true });
    expect((answer.missing as { email: string }[]).map((person) => person.email).sort()).toEqual([
      email("grace"),
      email("lin"),
    ]);
    expect(answer).not.toHaveProperty("summary");
    const grant = await drive.fromOrg(driveSlackGrantPath, {
      itemId: notes.id,
      sharerEmail: email("ada"),
      memberEmails: [email("grace"), email("lin")],
    });
    expect(grant.json).toEqual({ ok: true, title: "Hiring notes", granted: 2 });
    for (const who of ["grace", "lin"]) {
      expect((await drive.call(who, "GET", `/items/${doc.id}`)).json).toMatchObject({ access: { role: "viewer" } });
      expect((await drive.call(who, "GET", `/items/${notes.id}`)).status).toBe(200);
    }
    expect(await ask(notes.id, [email("grace"), email("lin")])).toMatchObject({
      everyoneCanOpen: true,
      summary: "We open two roles in March.",
    });
  });

  it("makes no offer when the sharer cannot open the page's linked document", async () => {
    const hidden = (await drive.call("grace", "POST", "/folders", { title: "Northwind private", parentId: null }))
      .json as DriveItem;
    const bytes = new TextEncoder().encode(documentJsonFromMarkdown("# Budget\n\nNumbers for next year."));
    const content = blobRefOf(bytes, "document.json", "application/json");
    await drive.upload("grace", content.sha256, bytes);
    const doc = (
      await drive.call("grace", "POST", "/items", {
        title: "Budget",
        parentId: hidden.id,
        manifest: { kind: "artifact", artifactKind: "document", language: null, content },
      })
    ).json as DriveItem;
    const budget = await page("Budget", null, { link: { url: `${testPublicUrl}/drive/i/${doc.id}`, title: "Budget" } });
    expect(await ask(budget.id, [email("lin")])).toMatchObject({ found: true, mayShare: false });
    const grant = await drive.fromOrg(driveSlackGrantPath, {
      itemId: budget.id,
      sharerEmail: email("ada"),
      memberEmails: [email("lin")],
    });
    expect(grant.json).toEqual({ ok: false, error: "forbidden" });
    expect((await drive.call("lin", "GET", `/items/${budget.id}`)).status).toBe(404);
  });

  it("keeps the notes of the hidden context tab out of the sentence", async () => {
    const titleOnly = await page("Pricing", null, { html: "<h1>Pricing</h1>" });
    await drive.call("ada", "POST", "/pages/publish", {
      folderId: null,
      tab: "context",
      title: "Pricing",
      markdown: "Private reminder for the AI",
    });
    await viewer(titleOnly.id, "grace");
    const answer = await ask(titleOnly.id, [email("grace")]);
    expect(answer).toMatchObject({ everyoneCanOpen: true });
    expect(answer).not.toHaveProperty("summary");
  });

  it("sends only the status when someone in the channel cannot open the item", async () => {
    const company = await folder("Northwind sales", null);
    const notes = await page("Sales notes", company.id, { html: launchHtml });
    await viewer(company.id, "grace");
    const answer = await ask(notes.id, [email("grace"), email("lin")]);
    expect(answer).toMatchObject({ found: true, everyoneCanOpen: false, status: "draft" });
    expect(answer).not.toHaveProperty("path");
    expect(answer).not.toHaveProperty("summary");
  });

  it("does not let a company member who never signed in keep the preview short", async () => {
    const notes = await page("Account notes", null, { html: launchHtml });
    await viewer(notes.id, "grace");
    const answer = await ask(notes.id, [email("grace"), "nobody@northwind.example.com"]);
    expect(answer).toMatchObject({ everyoneCanOpen: true, missing: [] });
    expect(answer).toHaveProperty("summary");
    const outside = await ask(notes.id, [email("grace"), "eve@elsewhere.example.org"]);
    expect(outside).toMatchObject({ everyoneCanOpen: false, missing: [] });
    expect(outside).not.toHaveProperty("summary");
  });

  it("leaves out a folder that someone in the channel cannot open", async () => {
    const company = await folder("Northwind finance", null);
    const notes = await page("Finance notes", company.id, { html: launchHtml });
    await viewer(notes.id, "grace");
    const answer = await ask(notes.id, [email("grace")]);
    expect(answer).toMatchObject({ everyoneCanOpen: true, summary: expect.any(String) });
    expect(answer).not.toHaveProperty("path");
  });

  it("answers for an item with no status or text", async () => {
    const empty = await folder("Northwind empty", null);
    const answer = await ask(empty.id, []);
    expect(answer).toMatchObject({ found: true, kind: "folder", everyoneCanOpen: true });
    expect(answer).not.toHaveProperty("summary");
    expect(answer).not.toHaveProperty("status");
  });

  it("still parses an answer from a Drive that does not send the preview fields", () => {
    const parsed = DriveSlackAccessAnswer.parse({
      found: true,
      title: "Launch plan",
      kind: "artifact",
      mayShare: true,
      missing: [],
    });
    expect(parsed).toMatchObject({ found: true, title: "Launch plan" });
    expect(parsed).not.toHaveProperty("everyoneCanOpen");
  });
});

describe("previewSummary", () => {
  it("drops the title the text starts with, once or twice", () => {
    expect(previewSummary("Launch plan Launch plan The first release ships on Friday.", "Launch plan")).toBe(
      "The first release ships on Friday.",
    );
    expect(previewSummary("Planning ahead for the quarter", "Plan")).toBe("Planning ahead for the quarter");
  });

  it("leaves out an item whose text is only its title", () => {
    expect(previewSummary("Launch plan", "Launch plan")).toBeUndefined();
    expect(previewSummary("   ", "Launch plan")).toBeUndefined();
  });

  it("cuts a long text at a word boundary and marks the cut", () => {
    const text = Array.from({ length: 80 }, (_, index) => `word${index}`).join(" ");
    const summary = previewSummary(text, "Other title") ?? "";
    expect(summary.endsWith("…")).toBe(true);
    expect(Array.from(summary).length).toBeLessThanOrEqual(maxSlackPreviewSummaryChars + 1);
    expect(text.startsWith(summary.slice(0, -1))).toBe(true);
    expect(text.charAt(summary.length - 1)).toBe(" ");
  });

  it("cuts a long text without spaces at the limit", () => {
    const summary = previewSummary("😀".repeat(500), "Other title") ?? "";
    expect(Array.from(summary)).toHaveLength(maxSlackPreviewSummaryChars + 1);
  });
});
