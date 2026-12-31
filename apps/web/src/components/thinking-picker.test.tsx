import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import {
  ThinkingChip,
  ThinkingTrack,
  choiceIndex,
  knobFraction,
  pointedIndex,
  steppedChoice,
  thinkingChoices,
} from "./thinking-picker.tsx";

const levels = ["quick", "normal", "deep", "max"] as const;

describe("thinking choices", () => {
  it("puts Auto first, then the levels the model accepts", () => {
    expect(thinkingChoices(levels)).toEqual([null, "quick", "normal", "deep", "max"]);
    expect(thinkingChoices(["normal", "deep"])).toEqual([null, "normal", "deep"]);
  });

  it("falls back to Auto when the value is not offered", () => {
    expect(choiceIndex(thinkingChoices(["normal"]), "max")).toBe(0);
    expect(choiceIndex(thinkingChoices(levels), "deep")).toBe(3);
  });

  it("steps with the arrow keys and stops at the ends", () => {
    const choices = thinkingChoices(levels);
    expect(steppedChoice(choices, "normal", "ArrowRight")).toBe("deep");
    expect(steppedChoice(choices, "normal", "ArrowLeft")).toBe("quick");
    expect(steppedChoice(choices, null, "ArrowLeft")).toBeNull();
    expect(steppedChoice(choices, "max", "ArrowUp")).toBe("max");
    expect(steppedChoice(choices, "deep", "Home")).toBeNull();
    expect(steppedChoice(choices, null, "End")).toBe("max");
    expect(steppedChoice(choices, "deep", "Enter")).toBeUndefined();
  });
});

describe("dragging the knob", () => {
  it("snaps to the nearest stop and stays inside the track", () => {
    expect(pointedIndex(0, 5)).toBe(0);
    expect(pointedIndex(0.19, 5)).toBe(0);
    expect(pointedIndex(0.21, 5)).toBe(1);
    expect(pointedIndex(0.55, 5)).toBe(2);
    expect(pointedIndex(0.99, 5)).toBe(4);
    expect(pointedIndex(-0.4, 5)).toBe(0);
    expect(pointedIndex(1.7, 5)).toBe(4);
  });

  it("keeps the knob between the first and the last stop", () => {
    expect(knobFraction(-1, 5)).toBeCloseTo(0.1);
    expect(knobFraction(0.42, 5)).toBeCloseTo(0.42);
    expect(knobFraction(2, 5)).toBeCloseTo(0.9);
  });
});

describe("ThinkingTrack", () => {
  it("renders one radio per choice with the picked one checked", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <ThinkingTrack levels={levels} value="deep" onChange={() => undefined} />
      </I18nProvider>,
    );
    expect(html.match(/role="radio"/g)).toHaveLength(5);
    expect(html).toContain('data-choice="deep" class="on"');
    expect(html).toContain("--count:5");
    expect(html).toContain("--i:3");
    expect(html.match(/thinking-stop in/g)).toHaveLength(3);
  });
});

describe("ThinkingChip", () => {
  it("names the thinking control when it is on Auto and the level otherwise", () => {
    const auto = renderToStaticMarkup(
      <I18nProvider locale="en">
        <ThinkingChip levels={levels} value={null} onChange={() => undefined} />
      </I18nProvider>,
    );
    const deep = renderToStaticMarkup(
      <I18nProvider locale="en">
        <ThinkingChip levels={levels} value="deep" onChange={() => undefined} />
      </I18nProvider>,
    );
    expect(auto).toContain('class="thinking-chip-label">Thinking<');
    expect(deep).toContain('class="thinking-chip-label">Deep<');
    expect(deep).toContain('aria-label="Thinking: Deep"');
  });
});
