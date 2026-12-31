import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DriveComment, DriveItem } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { threadsOf } from "../../screens/drive/comment-threads.ts";
import type { CommentPlaces } from "../../screens/drive/design-comments.tsx";
import { CommentThreadBlock } from "./comment-thread.tsx";

const me = { id: "person_iara", email: "iara@northwind.example", name: "Iara Teles" };

const item: DriveItem = {
  id: "item_fair",
  kind: "artifact",
  title: "Spring fair",
  parentId: null,
  ownerId: "person_dana",
  ownerName: "Dana Reyes",
  teamFolder: false,
  currentVersion: 5,
  access: { owner: false, role: "editor" },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T10:00:00.000Z",
  trashedAt: null,
};

const places: CommentPlaces = {
  design: false,
  frameNames: new Map(),
  liveRows: null,
  liveBlocks: null,
  liveSlides: null,
  liveBoardPieces: null,
  liveSheets: null,
};

const comment = (extra: Partial<DriveComment> = {}): DriveComment => ({
  id: "comment_rent",
  parentId: null,
  author: { id: "person_dana", name: "Dana Reyes", email: "dana@northwind.example" },
  body: "Does the rent cover the screen?",
  version: 3,
  anchor: null,
  createdAt: "2026-03-01T10:00:00.000Z",
  deleted: false,
  mine: false,
  ...extra,
});

function render(comments: DriveComment[], canComment = true): string {
  const [thread] = threadsOf(comments);
  if (!thread) throw new Error("No thread");
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">
        <CommentThreadBlock
          thread={thread}
          places={places}
          item={item}
          me={me}
          canComment={canComment}
          on={false}
          brought={false}
          onShow={() => undefined}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const passage = {
  block: "screen",
  kind: "paragraph",
  span: "passage",
  quote: "The screen comes with the rent",
} as const;

describe("a conversation about a file on the phone", () => {
  it("leads to the passage and takes an answer", () => {
    const html = render([comment({ block: passage })]);
    expect(html).toContain("“The screen comes with the rent”");
    expect(html).toContain("Show where it is:");
    expect(html).toContain("Dana Reyes");
    expect(html).toContain('placeholder="Reply"');
    expect(html).toContain("Resolve");
  });

  it("says who resolved it and offers to open it again", () => {
    const html = render([
      comment({ resolved: { by: { id: "person_dana", name: "Dana Reyes" }, at: "2026-03-01T11:00:00.000Z" } }),
    ]);
    expect(html).toContain("Resolved by Dana Reyes");
    expect(html).toContain("Reopen");
    expect(html).toContain("About the whole file");
  });

  it("only reads when the person cannot comment", () => {
    const html = render([comment()], false);
    expect(html).not.toContain("Resolve");
    expect(html).not.toContain("<textarea");
  });

  it("offers more only on what the person wrote", () => {
    expect(render([comment()])).not.toContain('aria-label="More actions"');
    expect(render([comment({ mine: true })])).toContain('aria-label="More actions"');
  });

  it("tells the version of a comment older than the file", () => {
    expect(render([comment()])).toContain("v3");
    expect(render([comment({ version: 5 })])).not.toContain("v5");
  });
});
