import { describe, expect, it } from "vitest";
import { parsePartialJson } from "./partial-json.ts";

describe("parsePartialJson", () => {
  it("reads complete JSON as it is", () => {
    expect(parsePartialJson('{"title":"Plan","count":3}')).toEqual({ title: "Plan", count: 3 });
  });

  it("keeps the text of a string that is still arriving", () => {
    expect(parsePartialJson('{"title":"Northwind plan","content":"# Launch\\n\\nShip the be')).toEqual({
      title: "Northwind plan",
      content: "# Launch\n\nShip the be",
    });
  });

  it("drops an escape or a key that is cut in half", () => {
    expect(parsePartialJson('{"content":"Line one\\')).toEqual({ content: "Line one" });
    expect(parsePartialJson('{"content":"Caf\\u00e')).toEqual({ content: "Caf" });
    expect(parsePartialJson('{"title":"Plan","cont')).toEqual({ title: "Plan" });
    expect(parsePartialJson('{"title":"Plan","content":')).toEqual({ title: "Plan" });
  });

  it("keeps the finished items of an array and the started one", () => {
    expect(
      parsePartialJson('{"id":"art_1","operations":[{"type":"replace","block":"b1","markdown":"Done"},{"type":"app'),
    ).toEqual({
      id: "art_1",
      operations: [{ type: "replace", block: "b1", markdown: "Done" }, { type: "app" }],
    });
  });

  it("waits for a number or a literal to finish", () => {
    expect(parsePartialJson('{"baseVersion":1')).toEqual({});
    expect(parsePartialJson('{"baseVersion":12,"ok":tr')).toEqual({ baseVersion: 12 });
    expect(parsePartialJson('{"flag":true,')).toEqual({ flag: true });
  });

  it("returns null when nothing is usable yet", () => {
    expect(parsePartialJson("")).toBeNull();
    expect(parsePartialJson("  ")).toBeNull();
    expect(parsePartialJson("tr")).toBeNull();
  });
});
