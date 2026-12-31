import { describe, expect, it } from "vitest";
import { requestShape } from "./request-shape.ts";

describe("requestShape", () => {
  it("reads the input of a tool as names and values", () => {
    const detail = JSON.stringify(
      { title: "Freight plan", sendTo: "team", copies_left: 2, note: "", tags: null },
      null,
      2,
    );
    expect(requestShape(detail)).toEqual({
      text: "",
      facts: [
        { name: "Title", value: "Freight plan" },
        { name: "Send to", value: "team" },
        { name: "Copies left", value: "2" },
      ],
      cut: false,
    });
  });

  it("keeps the words that come before the input", () => {
    const shape = requestShape('Send this message to the client?\n\n{\n  "to": "sam@example.org"\n}');
    expect(shape.text).toBe("Send this message to the client?");
    expect(shape.facts).toEqual([{ name: "To", value: "sam@example.org" }]);
  });

  it("says when something is left out", () => {
    expect(requestShape(JSON.stringify({ title: "Plan", rows: [1, 2] })).cut).toBe(true);
    expect(requestShape(JSON.stringify({ a: 1, b: 2, c: 3, d: 4, e: 5 })).cut).toBe(true);
    expect(requestShape(JSON.stringify({ body: "x".repeat(200) })).cut).toBe(true);
    expect(requestShape("line\n".repeat(9)).cut).toBe(true);
  });

  it("shows a command as it is", () => {
    expect(requestShape("pnpm install --offline")).toEqual({ text: "pnpm install --offline", facts: [], cut: false });
    expect(requestShape('{"cut off": ')).toEqual({ text: '{"cut off":', facts: [], cut: false });
    expect(requestShape("")).toEqual({ text: "", facts: [], cut: false });
  });
});
