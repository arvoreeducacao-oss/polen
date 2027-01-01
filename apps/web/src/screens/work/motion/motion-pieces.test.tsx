import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { artifactActivityFraction, type ArtifactActivity } from "@polen/shared";
import { I18nProvider } from "../../../lib/i18n.tsx";
import { ArtifactChanges, ChangesToggle } from "./artifact-changes.tsx";
import { ArtifactProgress, activityMessage } from "./artifact-progress.tsx";
import { ArtifactSkeleton, skeletonShapeFor } from "./artifact-skeleton.tsx";

function render(node: ReactNode, locale: "en" | "pt-BR" = "en"): string {
  return renderToStaticMarkup(<I18nProvider locale={locale}>{node}</I18nProvider>);
}

const activity = (code: ArtifactActivity["code"], current: number | null, total: number | null): ArtifactActivity => ({
  code,
  current,
  total,
});

describe("ArtifactSkeleton", () => {
  it("takes the shape of each editable kind", () => {
    expect(skeletonShapeFor("document")).toBe("document");
    expect(skeletonShapeFor("markdown")).toBe("document");
    expect(skeletonShapeFor("spreadsheet")).toBe("sheet");
    expect(skeletonShapeFor("presentation")).toBe("slides");
    expect(skeletonShapeFor("deck")).toBe("slides");
    expect(skeletonShapeFor("video")).toBe("video");
    expect(skeletonShapeFor("board")).toBe("board");
    expect(skeletonShapeFor("html")).toBeNull();
    for (const kind of ["document", "spreadsheet", "presentation", "board"] as const) {
      const markup = render(<ArtifactSkeleton kind={kind} />);
      expect(markup).toContain('role="status"');
      expect(markup).toContain(`data-shape="${skeletonShapeFor(kind)}"`);
      expect(markup).toContain("Loading");
    }
  });

  it("falls back to the plain loading state for other kinds", () => {
    const markup = render(<ArtifactSkeleton kind="html" label="Opening the page" />);
    expect(markup).toContain("Opening the page");
    expect(markup).not.toContain("data-shape");
  });
});

describe("ArtifactProgress", () => {
  it("says which step Pólen is on, in the person's language", () => {
    expect(activityMessage(activity("writing_section", 2, 5))).toEqual({
      key: "motion.activity.writingSectionOf",
      vars: { current: 2, total: 5 },
    });
    expect(render(<ArtifactProgress activity={activity("writing_section", 2, 5)} fallback="" />)).toContain(
      "Writing section 2 of 5",
    );
    expect(render(<ArtifactProgress activity={activity("drawing_shape", 3, null)} fallback="" />, "pt-BR")).toContain(
      "Desenhando a forma 3",
    );
    expect(render(<ArtifactProgress activity={activity("filling_row", null, null)} fallback="" />)).toContain(
      "Filling the sheet",
    );
  });

  it("fills the line by the share of steps done and sweeps when the share is unknown", () => {
    expect(artifactActivityFraction(activity("building_slide", 1, 4))).toBeCloseTo(0.125);
    expect(artifactActivityFraction(activity("building_slide", 9, 4))).toBeCloseTo(0.875);
    expect(artifactActivityFraction(activity("saving", null, null))).toBeNull();
    expect(render(<ArtifactProgress activity={activity("writing_section", 3, 4)} fallback="" />)).toContain(
      "scaleX(0.625)",
    );
    const waiting = render(<ArtifactProgress activity={null} fallback="Moss is writing." />);
    expect(waiting).toContain("Moss is writing.");
    expect(waiting).toContain("indeterminate");
    expect(waiting).toContain('role="status"');
  });
});

describe("ArtifactChanges", () => {
  it("shows the words that changed and counts the changed lines", () => {
    const markup = render(
      <ArtifactChanges
        before={"# Launch plan\nShip the beta on Friday."}
        after={"# Launch plan\nShip the release on Monday.\nSend the survey."}
        from={3}
        to={4}
      />,
    );
    expect(markup).toContain("Changes from version 3 to 4");
    expect(markup).toContain("2 lines changed");
    expect(markup).toContain("<del>beta</del>");
    expect(markup).toContain("<ins>release</ins>");
    expect(markup).toContain("<ins>Send the survey.</ins>");
  });

  it("says when nothing changed and waits for the earlier version", () => {
    expect(render(<ArtifactChanges before="Same" after="Same" from={1} to={2} />)).toContain(
      "Nothing changed between these versions.",
    );
    expect(render(<ArtifactChanges before={null} after="Same" from={1} to={2} />, "pt-BR")).toContain(
      "Carregando as mudanças…",
    );
  });

  it("folds long runs of unchanged lines", () => {
    const before = Array.from({ length: 10 }, (_, index) => `Item ${index + 1}`).join("\n");
    const markup = render(<ArtifactChanges before={before} after={`${before}\nItem 11`} from={1} to={2} />);
    expect(markup).toContain("8 unchanged lines");
  });

  it("names the toggle by what it does next", () => {
    expect(render(<ChangesToggle showing={false} onToggle={() => undefined} />)).toContain("See what changed");
    const showing = render(<ChangesToggle showing onToggle={() => undefined} />);
    expect(showing).toContain("Back to the file");
    expect(showing).toContain('aria-pressed="true"');
  });
});
