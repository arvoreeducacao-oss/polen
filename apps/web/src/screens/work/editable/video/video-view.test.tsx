import { Video } from "@polen/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../../../lib/i18n.tsx";
import { editableKindViewFor } from "../registry.ts";
import { changedScenes } from "./changed-scenes.ts";
import VideoEditor from "./editor.tsx";
import { videoView } from "./index.ts";

const video = Video.parse({
  schemaVersion: 1,
  css: ".polen-slide{font-family:Figtree,sans-serif}",
  scenes: [
    { id: "s_open0001", name: "Opening", seconds: 3, html: "<h1>Northwind in 2027</h1>" },
    { id: "s_grow0001", name: "Growth", seconds: 6, html: "<p>1,200 orders</p>", transition: "push" },
  ],
});

const props = {
  artifactId: "art_video1",
  version: 2,
  title: "Northwind in 2027",
  readOnly: false,
  theme: "light" as const,
  onChange: () => undefined,
  onAskPolen: () => undefined,
};

function editor(): string {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <VideoEditor {...props} content={video} />
    </I18nProvider>,
  );
}

describe("video view", () => {
  it("is registered for the video kind and opens full screen to be watched", () => {
    expect(editableKindViewFor("video")).toBe(videoView);
    expect(videoView.watched).toBe(true);
    expect(videoView.Presenter).not.toBeNull();
  });

  it("shows the video, a button to play it, and every scene with its name", () => {
    const html = editor();
    expect(html.match(/class="video-scene-box"/g)).toHaveLength(2);
    expect(html).toContain("Opening");
    expect(html).toContain("Growth");
    expect(html).toContain('aria-label="Scene 1: Opening, 3 seconds"');
    expect(html).toContain('aria-label="Play"');
    expect(html).toContain("0:09");
    expect(html).toContain(`sandbox="allow-scripts"`);
  });

  it("offers to turn the sound off only when something is heard", () => {
    expect(editor()).not.toContain("Turn the sound off");
    const sound = {
      id: "voice-1",
      file: "file_00000000000voice",
      kind: "voice" as const,
      at: 0,
      seconds: 2,
      from: 0,
      volume: 1,
      fadeOut: 0,
      label: "Northwind doubled",
    };
    const html = renderToStaticMarkup(
      <I18nProvider locale="en">
        <VideoEditor {...props} content={{ ...video, sounds: [sound] }} />
      </I18nProvider>,
    );
    expect(html).toContain("Turn the sound off");
  });

  it("offers to ask for a change to the scene on screen", () => {
    expect(editor()).toContain("Ask for a change in scene 1");
  });
});

describe("changedScenes", () => {
  it("names the scenes that are new or different, and not the ones that only moved", () => {
    const [opening, growth] = video.scenes;
    const next = {
      ...video,
      scenes: [{ ...growth!, seconds: 5 }, opening!, { ...opening!, id: "s_end00001", name: "End" }],
    };
    expect(changedScenes(video, next)).toEqual(["s_grow0001", "s_end00001"]);
    expect(changedScenes(video, { ...video, scenes: [growth!, opening!] })).toEqual([]);
  });
});
