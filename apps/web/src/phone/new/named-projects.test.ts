import { describe, expect, it } from "vitest";
import { namedProjects } from "./named-projects.ts";

const named = (...names: string[]) => names.map((name) => ({ name }));

describe("namedProjects", () => {
  it("has nothing to say without projects", () => {
    expect(namedProjects([])).toEqual({ names: [], more: 0 });
  });

  it("names the first two and counts the rest", () => {
    expect(namedProjects(named("April Fair"))).toEqual({ names: ["April Fair"], more: 0 });
    expect(namedProjects(named("April Fair", "Support"))).toEqual({ names: ["April Fair", "Support"], more: 0 });
    expect(namedProjects(named("April Fair", "Support", "Board", "Site"))).toEqual({
      names: ["April Fair", "Support"],
      more: 2,
    });
  });
});
