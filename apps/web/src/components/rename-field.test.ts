import { describe, expect, it } from "vitest";
import { renamedValue } from "./rename-field.tsx";

describe("rename field", () => {
  it("saves a trimmed new name and ignores an empty or unchanged one", () => {
    expect(renamedValue("  Northwind Q3 review  ", "New chat", 120)).toBe("Northwind Q3 review");
    expect(renamedValue("   ", "Northwind Q3 review", 120)).toBeNull();
    expect(renamedValue("Northwind Q3 review ", "Northwind Q3 review", 120)).toBeNull();
  });

  it("keeps the name inside the limit of what it names", () => {
    expect(renamedValue("x".repeat(200), "New chat", 120)).toHaveLength(120);
    expect(renamedValue("x".repeat(200), "Northwind launch", 80)).toHaveLength(80);
  });
});
