import { describe, expect, it } from "vitest";
import { healStreamingMarkdown, nextRevealLength } from "./streaming.ts";

describe("nextRevealLength", () => {
  it("never passes the target and stays put once there", () => {
    expect(nextRevealLength(10, 12, 1000)).toBe(12);
    expect(nextRevealLength(12, 12, 16)).toBe(12);
    expect(nextRevealLength(20, 12, 16)).toBe(12);
  });

  it("moves at least one character per frame", () => {
    expect(nextRevealLength(0, 5, 0)).toBe(1);
  });

  it("drains a large burst faster than a small one", () => {
    const small = nextRevealLength(0, 20, 16) - 0;
    const large = nextRevealLength(0, 2000, 16) - 0;
    expect(large).toBeGreaterThan(small);
    expect(large).toBeLessThan(2000);
  });
});

describe("healStreamingMarkdown", () => {
  it("drops an opening marker that has nothing after it yet", () => {
    expect(healStreamingMarkdown("While the copy is **")).toBe("While the copy is ");
    expect(healStreamingMarkdown("Use `")).toBe("Use ");
    expect(healStreamingMarkdown("goes stale (*")).toBe("goes stale (");
  });

  it("closes bold, italic and inline code that are still open", () => {
    expect(healStreamingMarkdown("The **Cache-Control")).toBe("The **Cache-Control**");
    expect(healStreamingMarkdown("Send `If-None")).toBe("Send `If-None`");
    expect(healStreamingMarkdown("goes stale (*sta")).toBe("goes stale (*sta*");
    expect(healStreamingMarkdown("* a **bold *mixed")).toBe("* a **bold *mixed***");
  });

  it("treats a star at the start of a line as a list bullet", () => {
    expect(healStreamingMarkdown("* first item")).toBe("* first item");
  });

  it("keeps a marker that closes a span", () => {
    expect(healStreamingMarkdown("a **fresh** copy")).toBe("a **fresh** copy");
    expect(healStreamingMarkdown("an *old*")).toBe("an *old*");
  });

  it("shows the text of a link whose address is still arriving", () => {
    expect(healStreamingMarkdown("See [the spec](https://exa")).toBe("See the spec");
  });

  it("hides a heading or rule marker alone on the last line", () => {
    expect(healStreamingMarkdown("Intro\n\n## ")).toBe("Intro\n");
    expect(healStreamingMarkdown("Intro\n-")).toBe("Intro");
  });

  it("waits for the table header to be complete", () => {
    expect(healStreamingMarkdown("Headers:\n\n| Name | Use |")).toBe("Headers:\n");
    expect(healStreamingMarkdown("| Name | Use |\n| --- | --- |\n| ETag | ver")).toBe("| Name | Use |\n| --- | --- |");
    expect(healStreamingMarkdown("| Name | Use |\n| --- | --- |\n| ETag | version |")).toBe(
      "| Name | Use |\n| --- | --- |\n| ETag | version |",
    );
  });

  it("leaves an open code block alone", () => {
    const text = "```python\nprint(**";
    expect(healStreamingMarkdown(text)).toBe(text);
  });
});
