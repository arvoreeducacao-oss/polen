import { describe, expect, it } from "vitest";
import { lineDiffCounts } from "@polen/shared";
import { findLocalUrls } from "./agent-console.ts";
import { matchesGlob } from "./files.ts";
import { branchSlug } from "./git.ts";

describe("matchesGlob", () => {
  it("matches the file name when the glob has no slash", () => {
    expect(matchesGlob("src/billing/totals.ts", "*.ts")).toBe(true);
    expect(matchesGlob("src/billing/totals.tsx", "*.ts")).toBe(false);
    expect(matchesGlob("src/a.tsx", "*.{ts,tsx}")).toBe(true);
  });

  it("matches the whole path when the glob has a slash", () => {
    expect(matchesGlob("src/billing/totals.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("src/totals.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("test/totals.ts", "src/**/*.ts")).toBe(false);
  });
});

describe("lineDiffCounts", () => {
  it("counts changed lines", () => {
    expect(lineDiffCounts("a\nb\nc\n", "a\nB\nc\nd\n")).toEqual({ additions: 2, deletions: 1 });
    expect(lineDiffCounts("", "a\nb\n")).toEqual({ additions: 2, deletions: 0 });
    expect(lineDiffCounts("same\n", "same\n")).toEqual({ additions: 0, deletions: 0 });
  });
});

describe("findLocalUrls", () => {
  it("finds dev server addresses in colored output", () => {
    expect(findLocalUrls("  \u001b[32m➜\u001b[0m  Local:   http://localhost:5173/\n")).toEqual([
      "http://localhost:5173/",
    ]);
    expect(findLocalUrls("ready on http://0.0.0.0:3000.")).toEqual(["http://localhost:3000"]);
    expect(findLocalUrls("see https://example.com")).toEqual([]);
  });
});

describe("branchSlug", () => {
  it("keeps branch names short, plain and cut at a word", () => {
    expect(branchSlug("Fix the naïve café résumé parser for multiple currencies")).toBe(
      "fix-the-naive-cafe-resume-parser",
    );
    expect(branchSlug("Fix rounding")).toBe("fix-rounding");
    expect(branchSlug("!!!")).toBe("session");
  });
});
