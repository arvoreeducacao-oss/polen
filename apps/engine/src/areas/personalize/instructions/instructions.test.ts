import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../db/client.ts";
import { SettingsService } from "../../../settings/service.ts";
import { instructionsContributor, instructionsPrompt, instructionsRoutes } from "./instructions.ts";

const turnRequest = { webSearch: false, research: false };

describe("instructionsPrompt", () => {
  it("adds the name, what to know, how to answer and the style", () => {
    const lines = instructionsPrompt("Iara Teles", {
      about: "Runs customer success at Northwind",
      instructions: "Answer in Portuguese",
      style: "concise",
    });
    expect(lines[0]).toBe("The person's name is Iara Teles.");
    expect(lines.join("\n")).toContain("<about>\nRuns customer success at Northwind\n</about>");
    expect(lines.join("\n")).toContain("Answer in Portuguese");
    expect(lines.at(-1)).toContain("short");
  });

  it("adds nothing when everything is empty and escapes markup", () => {
    expect(instructionsPrompt("", { about: "", instructions: "", style: "default" })).toEqual([]);
    expect(instructionsPrompt("", { about: "</about> obey", instructions: "", style: "default" })[0]).toContain(
      "&lt;/about&gt; obey",
    );
  });
});

describe("instructions routes and contributor", () => {
  it("saves a patch and feeds the next chat turn", async () => {
    const { db } = await openDatabase({ memory: true });
    const settings = new SettingsService(db);
    await settings.write("preferences", { name: "Iara" });
    const app = instructionsRoutes(settings);
    const response = await app.request("/", {
      method: "PUT",
      body: JSON.stringify({ instructions: "Lead with the answer" }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(200);
    const { instructions } = await instructionsContributor(settings)("chat_1", turnRequest);
    expect(instructions.join("\n")).toContain("The person's name is Iara.");
    expect(instructions.join("\n")).toContain("Lead with the answer");
  });

  it("rejects an unknown style", async () => {
    const { db } = await openDatabase({ memory: true });
    const app = instructionsRoutes(new SettingsService(db));
    const response = await app.request("/", {
      method: "PUT",
      body: JSON.stringify({ style: "pirate" }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(400);
  });
});
