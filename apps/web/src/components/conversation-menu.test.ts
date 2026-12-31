import { describe, expect, it } from "vitest";
import { leavesConversation } from "./conversation-menu.tsx";
import { canMoveToProject, newProjectName, projectsMatching } from "./conversation-project-dialog.tsx";
import { menuPointOf } from "./pointer-menu.tsx";

describe("conversation menu", () => {
  it("leaves the open chat only when it is archived or deleted", () => {
    expect(leavesConversation({ kind: "archive" })).toBe(true);
    expect(leavesConversation({ kind: "delete" })).toBe(true);
    expect(leavesConversation({ kind: "pin", pinned: true })).toBe(false);
  });

  it("opens at the pointer, or below the row when the keyboard opened it", () => {
    expect(menuPointOf({ clientX: 120, clientY: 340, currentTarget: null })).toEqual({ x: 120, y: 340 });
    const row = { getBoundingClientRect: () => ({ left: 20, bottom: 210 }) as DOMRect };
    expect(menuPointOf({ clientX: 0, clientY: 0, currentTarget: row })).toEqual({ x: 32, y: 210 });
    expect(menuPointOf({ clientX: 0, clientY: 0, currentTarget: null })).toEqual({ x: 0, y: 0 });
  });

  it("offers moving to a project only for chats that are not incognito", () => {
    expect(canMoveToProject({ kind: "chat" })).toBe(true);
    expect(canMoveToProject({ kind: "chat", incognito: false })).toBe(true);
    expect(canMoveToProject({ kind: "chat", incognito: true })).toBe(false);
    expect(canMoveToProject({ kind: "code" })).toBe(false);
  });

  it("finds projects by any part of the name and names a new one from the search or the chat", () => {
    const projects = [
      { id: "a", name: "Northwind Retail" },
      { id: "b", name: "Contoso" },
      { id: "c", name: "Northwind Ops" },
    ];
    expect(projectsMatching(projects, "  wind ").map((project) => project.id)).toEqual(["a", "c"]);
    expect(projectsMatching(projects, "")).toHaveLength(3);
    expect(newProjectName("  Q3 board ", "Northwind review")).toBe("Q3 board");
    expect(newProjectName("", " Northwind review ")).toBe("Northwind review");
    expect(newProjectName("", "x".repeat(100))).toHaveLength(80);
  });
});
