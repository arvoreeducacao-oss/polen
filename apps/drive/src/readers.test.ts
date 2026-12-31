import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveTeamFolders } from "@polen/shared";
import { audienceOf } from "./readers.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rui" | "mae" | "tom";

const people: Record<Who, string> = {
  ada: "Ada Lovelace",
  grace: "Grace Hopper",
  lin: "Lin Wei",
  rui: "Rui Costa",
  mae: "Mae Jemison",
  tom: "Tom Kilburn",
};

const supportGroup = "group_support1";
const everyoneGroup = "group_everyone";

let drive: TestDrive;
const ids = {} as Record<Who, string>;

beforeAll(async () => {
  drive = await openTestDrive(Object.keys(people));
  for (const [who, name] of Object.entries(people) as [Who, string][]) {
    ids[who] = await drive.personId(who);
    await drive.database.query("UPDATE people SET name = $2 WHERE id = $1", [ids[who], name]);
  }
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [ids.ada]);
  await drive.database.query("INSERT INTO groups (id, name) VALUES ($1, 'Support'), ($2, 'Everyone')", [
    supportGroup,
    everyoneGroup,
  ]);
  await drive.database.query(
    "INSERT INTO group_members (group_id, person_id) VALUES ($1, $3), ($1, $4), ($1, $5), ($2, $6), ($2, $7), ($2, $3)",
    [supportGroup, everyoneGroup, ids.lin, ids.rui, ids.mae, ids.ada, ids.grace],
  );
});

afterAll(async () => {
  await drive.close();
});

async function folder(who: Who, title: string, parentId: string | null = null): Promise<DriveItem> {
  return (await drive.call(who, "POST", "/folders", { title, parentId })).json as DriveItem;
}

async function share(item: DriveItem, principal: { kind: "person" | "group"; id: string }, role = "viewer") {
  expect((await drive.call("ada", "PUT", `/items/${item.id}/grants`, { principal, role })).status).toBe(200);
}

async function listed(who: Who, path: string, id: string): Promise<DriveItem | undefined> {
  const items = (await drive.call(who, "GET", path)).json.items as DriveItem[];
  return items.find((item) => item.id === id);
}

describe("who can open each listed item", () => {
  it("counts no one when only the owner can open it", async () => {
    const plans = await folder("ada", "Private plans");
    expect((await listed("ada", "/mine", plans.id))?.readers).toEqual({ count: 0, people: [] });
  });

  it("names the one person an item was shared with, in every listing and on the item", async () => {
    const roadmap = await folder("ada", "Roadmap");
    await share(roadmap, { kind: "person", id: ids.grace });
    const readers = { count: 1, people: [{ id: ids.grace, name: "Grace Hopper" }] };
    expect((await listed("ada", "/mine", roadmap.id))?.readers).toEqual(readers);
    expect((await listed("grace", "/shared", roadmap.id))?.readers).toEqual(readers);
    expect((await drive.call("grace", "GET", `/items/${roadmap.id}`)).json.readers).toEqual(readers);
  });

  it("counts every member of a group once, even with a grant of their own too", async () => {
    const playbook = await folder("ada", "Support playbook");
    await share(playbook, { kind: "group", id: supportGroup });
    await share(playbook, { kind: "person", id: ids.lin }, "editor");
    expect((await listed("ada", "/mine", playbook.id))?.readers).toEqual({
      count: 3,
      people: [
        { id: ids.lin, name: "Lin Wei" },
        { id: ids.mae, name: "Mae Jemison" },
        { id: ids.rui, name: "Rui Costa" },
      ],
    });
  });

  it("shows the photo of each reader who has a safe one from the directory, and nothing for the others", async () => {
    const photo = "https://lh3.googleusercontent.com/a/grace-photo=s96-c";
    await drive.database.query("UPDATE people SET picture = $2 WHERE id = $1", [ids.grace, photo]);
    await drive.database.query("UPDATE people SET picture = 'javascript:alert(1)' WHERE id = $1", [ids.lin]);
    const minutes = await folder("ada", "Board minutes");
    await share(minutes, { kind: "person", id: ids.grace });
    await share(minutes, { kind: "person", id: ids.lin });
    await share(minutes, { kind: "person", id: ids.mae });
    const readers = {
      count: 3,
      people: [
        { id: ids.grace, name: "Grace Hopper", picture: photo },
        { id: ids.lin, name: "Lin Wei" },
        { id: ids.mae, name: "Mae Jemison" },
      ],
    };
    expect((await listed("ada", "/mine", minutes.id))?.readers).toEqual(readers);
    expect((await drive.call("mae", "GET", `/items/${minutes.id}`)).json.readers).toEqual(readers);
    await drive.database.query("UPDATE people SET picture = NULL WHERE id = ANY($1)", [[ids.grace, ids.lin]]);
  });

  it("gives an item inside a shared folder the folder's readers", async () => {
    const pricing = await folder("ada", "Pricing");
    await share(pricing, { kind: "person", id: ids.tom });
    const inside = await folder("ada", "Discounts", pricing.id);
    const readers = { count: 1, people: [{ id: ids.tom, name: "Tom Kilburn" }] };
    expect((await listed("ada", `/folders/${pricing.id}/children`, inside.id))?.readers).toEqual(readers);
    expect((await listed("tom", `/folders/${pricing.id}/children`, inside.id))?.readers).toEqual(readers);
  });

  it("never lists the owner, whether through a group or as the owner of the folder above", async () => {
    const allHands = await folder("ada", "All hands");
    await share(allHands, { kind: "group", id: everyoneGroup });
    expect((await listed("ada", "/mine", allHands.id))?.readers).toEqual({
      count: 2,
      people: [
        { id: ids.grace, name: "Grace Hopper" },
        { id: ids.lin, name: "Lin Wei" },
      ],
    });

    const drafts = await folder("ada", "Drafts");
    await share(drafts, { kind: "person", id: ids.grace }, "editor");
    const notes = await folder("grace", "Grace's notes", drafts.id);
    expect((await listed("grace", `/folders/${drafts.id}/children`, notes.id))?.readers).toEqual({
      count: 1,
      people: [{ id: ids.ada, name: "Ada Lovelace" }],
    });
  });

  it("names at most three people, in order of name, and leaves out people who left", async () => {
    const launch = await folder("ada", "Launch");
    for (const who of ["tom", "rui", "mae", "lin", "grace"] as const) {
      await share(launch, { kind: "person", id: ids[who] });
    }
    expect((await listed("ada", "/mine", launch.id))?.readers).toEqual({
      count: 5,
      people: [
        { id: ids.grace, name: "Grace Hopper" },
        { id: ids.lin, name: "Lin Wei" },
        { id: ids.mae, name: "Mae Jemison" },
      ],
    });
    await drive.database.query("UPDATE people SET active = false WHERE id = $1", [ids.grace]);
    expect((await listed("ada", "/mine", launch.id))?.readers).toEqual({
      count: 4,
      people: [
        { id: ids.lin, name: "Lin Wei" },
        { id: ids.mae, name: "Mae Jemison" },
        { id: ids.rui, name: "Rui Costa" },
      ],
    });
    await drive.database.query("UPDATE people SET active = true WHERE id = $1", [ids.grace]);
  });

  it("counts everyone who can open a team folder, which has no owner", async () => {
    const created = await drive.call("ada", "POST", "/folders", {
      title: "Support team",
      parentId: null,
      teamGroupId: supportGroup,
    });
    const team = created.json as DriveItem;
    const folders = (await drive.call("lin", "GET", "/team-folders")).json as DriveTeamFolders;
    expect(folders.items.find((item) => item.id === team.id)?.readers).toEqual({
      count: 4,
      people: [
        { id: ids.ada, name: "Ada Lovelace" },
        { id: ids.lin, name: "Lin Wei" },
        { id: ids.mae, name: "Mae Jemison" },
      ],
    });
  });
});

describe("the audience an approval page shows", () => {
  it("names the group of a team folder and counts everyone who can open it", async () => {
    const created = await drive.call("ada", "POST", "/folders", {
      title: "Support desk",
      parentId: null,
      teamGroupId: supportGroup,
    });
    const team = created.json as DriveItem;
    expect(await audienceOf(drive.database, team.id)).toEqual({
      company: false,
      groups: ["Support"],
      groupCount: 1,
      people: 4,
    });
  });

  it("counts only the owner in a folder nobody else can open", async () => {
    const own = (await drive.call("tom", "POST", "/folders", { title: "Drafts", parentId: null })).json as DriveItem;
    expect(await audienceOf(drive.database, own.id)).toEqual({ company: false, groups: [], groupCount: 0, people: 1 });
  });
});
