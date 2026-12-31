import { describe, expect, it } from "vitest";
import type { DriveAccessList, DrivePrincipalSummary } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { roleChoices, shareFailure, shareOptions } from "./sharing.ts";

const person = (id: string, name: string): DrivePrincipalSummary => ({
  principal: { kind: "person", id },
  name,
  email: `${id}@northwind.example`,
  members: null,
  picture: null,
});
const agent: DrivePrincipalSummary = { ...person("agent_desk", "Front desk"), agent: true };
const dana = person("person_dana", "Dana Reyes");
const caio = person("person_caio", "Caio Lemos");
const iara = person("person_iara", "Iara Teles");

const list: DriveAccessList = {
  owner: { id: "person_iara", name: "Iara Teles", email: "iara@northwind.example", picture: null },
  entries: [
    { ...dana, role: "editor", inheritedFrom: null },
    { ...caio, role: "viewer", inheritedFrom: { id: "folder_fair", title: "Spring fair" } },
  ],
  company: null,
  canShare: true,
};

const names = (options: DrivePrincipalSummary[]) => options.map(({ name }) => name);

describe("who can still be added", () => {
  it("leaves out the owner and who has access here, and keeps who only has it from the folder", () => {
    const found = shareOptions([dana, caio, iara], { item: { kind: "file" }, list, picked: [] });
    expect(names(found)).toEqual(["Caio Lemos"]);
  });

  it("leaves out who is already picked", () => {
    expect(shareOptions([caio], { item: { kind: "file" }, list, picked: [caio] })).toEqual([]);
  });

  it("offers a company agent only on a folder", () => {
    expect(shareOptions([agent], { item: { kind: "file" }, list, picked: [] })).toEqual([]);
    expect(names(shareOptions([agent], { item: { kind: "folder" }, list, picked: [] }))).toEqual(["Front desk"]);
  });
});

describe("the roles on offer", () => {
  it("never offers to edit a chat, and still shows a role given before", () => {
    expect(roleChoices({ kind: "conversation" }, "viewer")).toEqual(["viewer", "commenter"]);
    expect(roleChoices({ kind: "conversation" }, "editor")).toEqual(["viewer", "commenter", "editor"]);
    expect(roleChoices({ kind: "file" }, "editor")).toEqual(["viewer", "commenter", "editor"]);
  });
});

describe("why a change did not go through", () => {
  it("tells an agent's limit from a person's", () => {
    const refused = new ApiError(403, "forbidden");
    expect(shareFailure(refused, agent)).toBe("drive.share.agentCap");
    expect(shareFailure(refused, dana)).toBe("drive.share.forbidden");
    expect(shareFailure(new ApiError(409, "last_editor"))).toBe("drive.share.lastEditor");
    expect(shareFailure(new Error("offline"))).toBe("drive.share.failed");
  });
});
