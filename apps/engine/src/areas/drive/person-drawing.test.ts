import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { personDrawing, personDrawingRoute, personPicture } from "./person-drawing.ts";

describe("a person's picture", () => {
  it("is the profile photo, or the drawing made from the person's id", () => {
    expect(personPicture({ id: "person_ada_0001", picture: "https://lh3.googleusercontent.com/a/ada" })).toBe(
      "https://lh3.googleusercontent.com/a/ada",
    );
    expect(personPicture({ id: "person_ada_0001" })).toBe("/api/drive/people/person_ada_0001/drawing");
    expect(personPicture({ id: "../me" })).toBeNull();
  });

  it("draws the same svg for the same person, and refuses an id that is not one", async () => {
    const app = new Hono().get(personDrawingRoute, personDrawing);
    const first = await app.request("/people/person_ada_0001/drawing");
    const again = await app.request("/people/person_ada_0001/drawing");
    const other = await app.request("/people/person_lin_0001/drawing");
    expect(first.headers.get("content-type")).toBe("image/svg+xml");
    expect(first.headers.get("content-security-policy")).toContain("sandbox");
    const svg = await first.text();
    expect(svg).toMatch(/^<svg/);
    expect(await again.text()).toBe(svg);
    expect(await other.text()).not.toBe(svg);
    expect((await app.request("/people/bad/drawing")).status).toBe(404);
  });
});
