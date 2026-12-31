import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { directoryPersonFinder, rememberingPersonFinder } from "./person-finder.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

beforeAll(async () => {
  drive = await openTestDrive(["ana", "anabel", "bob"]);
  const names = { ana: "Ana Lima", anabel: "Anabel Souza", bob: "Bob Reis" };
  for (const [who, name] of Object.entries(names)) {
    await drive.database.query("UPDATE people SET name = $1 WHERE id = $2", [name, await drive.personId(who)]);
  }
});

afterAll(async () => {
  await drive.close();
});

describe("finding a person written by name", () => {
  it("matches the exact name or e-mail", async () => {
    const find = directoryPersonFinder(drive.database);
    expect(await find("ana lima")).toEqual({ personId: await drive.personId("ana"), name: "Ana Lima" });
    expect(await find("Ana")).toBeNull();
    expect(await find("bob@northwind.example.com")).toEqual({
      personId: await drive.personId("bob"),
      name: "Bob Reis",
    });
  });

  it("takes the only partial match and refuses an ambiguous or unknown one", async () => {
    const find = directoryPersonFinder(drive.database);
    expect(await find("Anabel")).toEqual({ personId: await drive.personId("anabel"), name: "Anabel Souza" });
    expect(await find("Lima")).toEqual({ personId: await drive.personId("ana"), name: "Ana Lima" });
    expect(await find("an")).toBeNull();
    expect(await find("Nobody Here")).toBeNull();
    expect(await find("%")).toBeNull();
  });

  it("answers from memory after the first look-up", async () => {
    let lookups = 0;
    const people = rememberingPersonFinder(async (name) => {
      lookups += 1;
      return name === "ana" ? { personId: "person_ana", name: "ana" } : null;
    });
    expect(await people.remembered("ana")).toBeNull();
    expect(await people.find("ana")).toEqual({ personId: "person_ana", name: "ana" });
    expect(await people.find("Ana ")).toEqual({ personId: "person_ana", name: "ana" });
    expect(await people.remembered("ANA")).toEqual({ personId: "person_ana", name: "ana" });
    expect(lookups).toBe(1);
  });
});
