import { describe, expect, it } from "vitest";
import { barAt, destinationAt, phoneDestinations } from "./destinations.ts";

describe("destinationAt", () => {
  it("finds the destination of each bar path", () => {
    for (const destination of phoneDestinations) expect(destinationAt(destination.path)).toBe(destination);
    expect(destinationAt("/files/")?.id).toBe("drive");
  });

  it("stays in the Drive inside a folder and in the trash", () => {
    expect(destinationAt("/drive/f/folder_1")?.id).toBe("drive");
    expect(destinationAt("/drive/trash")?.id).toBe("drive");
    expect(destinationAt("/drive/i/item_1")).toBeNull();
  });

  it("puts the bar away during a search", () => {
    expect(barAt({ pathname: "/files", search: "?in=folders" })?.id).toBe("drive");
    expect(barAt({ pathname: "/files", search: "?q=" })).toBeNull();
    expect(barAt({ pathname: "/files", search: "?q=fair" })).toBeNull();
    expect(barAt({ pathname: "/new", search: "" })).toBeNull();
  });

  it("keeps the bar with the agent, and puts it away while a file is open there", () => {
    expect(barAt({ pathname: "/agents", search: "" })?.id).toBe("agent");
    expect(barAt({ pathname: "/agents", search: "?artifact=art_1" })).toBeNull();
  });

  it("has no destination inside a chat, a file or a setting", () => {
    for (const place of ["/c/chat_1", "/new", "/files/file_1", "/agents/me/subjects", "/settings/ai"]) {
      expect(destinationAt(place)).toBeNull();
    }
  });
});
