import { describe, expect, it } from "vitest";
import type { ExecutorQuestionText } from "@polen/shared";
import { layerAnswer } from "./question-answer.ts";

const site: ExecutorQuestionText = {
  title: "Open shop.northwind.example in your browser?",
  detail: "https://shop.northwind.example/",
  code: "https://shop.northwind.example/",
  reason: null,
  points: [],
  allow: "Allow once",
  always: "Always allow this site",
  deny: "Deny",
};

describe("the answer that comes back from the question over the chat", () => {
  it("keeps Allow, and Always when the question offered it", () => {
    expect(layerAnswer("allow", site)).toBe("allow");
    expect(layerAnswer("always", site)).toBe("always");
  });

  it("turns Always into Allow when the question did not offer it", () => {
    expect(layerAnswer("always", { ...site, always: null })).toBe("allow");
  });

  it("reads anything else as Deny", () => {
    expect(layerAnswer("deny", site)).toBe("deny");
    expect(layerAnswer(undefined, site)).toBe("deny");
    expect(layerAnswer({ answer: "allow" }, site)).toBe("deny");
  });
});
