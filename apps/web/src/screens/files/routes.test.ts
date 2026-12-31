import { matchRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import { filesRoutes } from "./routes.tsx";

describe("files routes", () => {
  it("keeps the search field on the page when a search leaves a folder or the trash", () => {
    const layouts = ["/files", "/drive/f/folder1", "/drive/trash"].map(
      (path) => matchRoutes(filesRoutes, path)?.[0]?.route,
    );
    expect(layouts[0]?.children).toHaveLength(3);
    expect(new Set(layouts).size).toBe(1);
  });

  it("opens one file outside the tree", () => {
    expect(matchRoutes(filesRoutes, "/files/file1")).toHaveLength(1);
  });
});
