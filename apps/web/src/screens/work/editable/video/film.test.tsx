import { DriveComment, type DriveItem } from "@polen/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { threadsOf } from "../../../drive/comment-threads.ts";
import { Film } from "./film.tsx";
import { filmThreads, type FilmComments } from "./video-comments.ts";

const comment = DriveComment.parse({
  id: "comment_00000001",
  parentId: null,
  author: null,
  body: "The jar is empty here",
  version: 1,
  anchor: null,
  film: { at: 25, mark: [[[0.2, 0.4]]] },
  createdAt: "2027-01-04T10:00:00.000Z",
  deleted: false,
  mine: false,
});

const comments = (change: Partial<FilmComments> = {}): FilmComments => ({
  item: { id: "item_film0001", access: { owner: true, role: "editor" } } as DriveItem,
  me: { id: "person_ada_0001", email: "ada@northwind.example.com", name: "Ada" },
  threads: filmThreads(threadsOf([comment]), null),
  focused: null,
  focusRequest: 0,
  canComment: true,
  cardHere: false,
  onFocus: () => undefined,
  ...change,
});

const film = (given: FilmComments | null) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider locale="en">
        <Film url="blob:film" name="northwind.mp4" comments={given} />
      </I18nProvider>
    </QueryClientProvider>,
  );

describe("a video file in the Drive", () => {
  it("plays with the controls of the video editor and offers to comment", () => {
    const html = film(comments());
    expect(html).toContain('aria-label="Video northwind.mp4"');
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain('aria-label="Turn the sound off"');
    expect(html).toContain('aria-label="Speed 1×"');
    expect(html).toContain('title="Comment"');
    expect(html).toContain('aria-label="Full screen"');
  });

  it("offers no comment to who may only watch, or on a copy kept offline", () => {
    expect(film(comments({ canComment: false }))).not.toContain('title="Comment"');
    expect(film(null)).not.toContain('title="Comment"');
  });

  it("opens the conversation under the picture on a phone", () => {
    const html = film(comments({ focused: comment.id, cardHere: true }));
    expect(html).toContain("The jar is empty here");
    expect(html).toContain("0:25");
  });
});
