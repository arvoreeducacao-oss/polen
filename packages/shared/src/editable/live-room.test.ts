import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { editableKindSpecs, type AnyEditableKindSpec } from "../editable.ts";
import { BoardScene, emptyBoardScene } from "../board/scene.ts";
import { blankHtmlDeck, type HtmlDeck } from "../deck/deck.ts";
import { blankDesign, designDeviceSizes, type Design } from "../design/design.ts";
import { DeckElement, blankDeckSlide, type Deck } from "../presentation/deck.ts";
import { Workbook } from "../spreadsheet/workbook.ts";
import { blankVideo, type Video } from "../video/video.ts";
import { presentationSpec } from "./presentation.ts";
import { documentRoomFragmentName } from "./document-room.ts";
import {
  isLiveRoomKind,
  liveRoomContentName,
  liveRoomKindOf,
  liveRoomSnapshot,
  liveRoomState,
  readLiveRoom,
  writeLiveRoom,
  writeLiveRoomChange,
  type LiveRoomKind,
} from "./live-room.ts";

function board(): BoardScene {
  return BoardScene.parse({
    ...emptyBoardScene(),
    appState: { viewBackgroundColor: "#ffffff", gridSize: 20 },
    elements: [
      { id: "box1", type: "rectangle", x: 0, y: 0, width: 240, height: 120, backgroundColor: "#ffec99" },
      { id: "label1", type: "text", x: 20, y: 20, text: "Northwind import", originalText: "Northwind import" },
      {
        id: "arrow1",
        type: "arrow",
        x: 240,
        y: 60,
        points: [
          [0, 0],
          [160, 0],
        ],
        endArrowhead: "arrow",
      },
      { id: "oval1", type: "ellipse", x: 400, y: 0, width: 120, height: 120, groupIds: ["group1"] },
    ],
  });
}

function presentation(): Deck {
  return presentationSpec.content.parse({
    ...presentationSpec.empty(),
    footer: "Northwind · July 8",
    slides: [
      { ...blankDeckSlide("title", "s_title001"), title: "Northwind 2027", notes: "Open with the numbers" },
      {
        ...blankDeckSlide("bullets", "s_bullet01"),
        title: "What changed",
        items: [
          { heading: "Imports", body: "Two weeks" },
          { heading: "Pricing", body: "Per seat" },
        ],
        placements: { heading: { z: 2 } },
        elements: [
          DeckElement.parse({ id: "e_note0001", kind: "text", frame: { x: 80, y: 600, w: 400, h: 60 }, text: "Q3" }),
          DeckElement.parse({ id: "e_shape001", kind: "shape", frame: { x: 600, y: 80, w: 200, h: 200 } }),
        ],
      },
      { ...blankDeckSlide("title", "s_close001"), title: "Thank you" },
    ],
  });
}

function htmlDeck(): HtmlDeck {
  const deck = blankHtmlDeck("s_open0001");
  return {
    ...deck,
    slides: [
      ...deck.slides,
      { id: "s_plan0001", html: "<h1>Plans</h1><p>Starter and Team</p>", notes: "Say the price", transition: "fade" },
      { id: "s_ask00001", html: "<h1>Questions</h1>", notes: "", transition: "none" },
    ],
  };
}

function design(): Design {
  const blank = blankDesign("f_home0001");
  const phone = designDeviceSizes.phone;
  return {
    ...blank,
    frames: [
      ...blank.frames,
      { id: "f_plan0001", name: "Plans", device: "phone", x: 480, y: 0, ...phone, html: "<h1>Plans</h1>" },
      { id: "f_pay00001", name: "Payment", device: "phone", x: 960, y: 0, ...phone, html: "<button>Pay</button>" },
    ],
  };
}

function spreadsheet(): Workbook {
  return Workbook.parse({
    schemaVersion: 1,
    sheets: [
      {
        id: "sheet-1",
        name: "Budget",
        cells: { A1: { value: "Venue" }, B1: { value: 2000 }, B2: { formula: "=SUM(B1:B1)" } },
        columns: { A: { width: 160 } },
      },
    ],
  });
}

function video(): Video {
  const opening = blankVideo("s_open0001");
  return {
    ...opening,
    format: "portrait",
    scenes: [
      { ...opening.scenes[0]!, name: "Opening" },
      {
        id: "s_plan0001",
        name: "Growth",
        seconds: 3.4,
        html: "<p><b data-count>1,200</b> orders</p>",
        transition: "push",
      },
    ],
  };
}

const fixtures: Record<LiveRoomKind, () => object> = {
  board,
  presentation,
  deck: htmlDeck,
  design,
  spreadsheet,
  video,
};

function specOf(kind: LiveRoomKind): AnyEditableKindSpec {
  const spec = editableKindSpecs[kind];
  if (!spec) throw new Error(`no spec for ${kind}`);
  return spec;
}

function twins<Content extends object>(kind: LiveRoomKind, content: Content): [Y.Doc, Y.Doc] {
  const state = liveRoomState(kind, content);
  return [0, 1].map(() => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return doc;
  }) as [Y.Doc, Y.Doc];
}

function sync(left: Y.Doc, right: Y.Doc): void {
  Y.applyUpdate(right, Y.encodeStateAsUpdate(left, Y.encodeStateVector(right)));
  Y.applyUpdate(left, Y.encodeStateAsUpdate(right, Y.encodeStateVector(left)));
}

function contentOf<Content>(doc: Y.Doc, kind: LiveRoomKind): Content {
  const room = readLiveRoom(doc);
  expect(room?.kind).toBe(kind);
  return specOf(kind).content.parse(room?.content) as Content;
}

function idsOf(list: readonly { id: string }[]): string[] {
  return list.map((item) => item.id);
}

describe("live room mirror", () => {
  it("brings every live kind back exactly as it went in", () => {
    for (const kind of Object.keys(fixtures) as LiveRoomKind[]) {
      const original = specOf(kind).content.parse(fixtures[kind]());
      const doc = new Y.Doc();
      Y.applyUpdate(doc, liveRoomState(kind, original as object));
      expect(liveRoomKindOf(doc)).toBe(kind);
      expect(contentOf(doc, kind)).toEqual(original);
    }
  });

  it("tells a live room from a document room and from kinds that have no live room", () => {
    const doc = new Y.Doc();
    doc.getXmlFragment(documentRoomFragmentName).insert(0, [new Y.XmlElement("blockGroup")]);
    expect(readLiveRoom(doc)).toBeNull();
    expect(isLiveRoomKind("document")).toBe(false);
    expect(isLiveRoomKind("spreadsheet")).toBe(true);
    expect(isLiveRoomKind("toString")).toBe(false);
    expect(isLiveRoomKind("markdown")).toBe(false);
    expect(isLiveRoomKind("board")).toBe(true);
  });

  it("writes nothing when nothing changed, and only the typed characters when someone types", () => {
    const deck = htmlDeck();
    const doc = new Y.Doc();
    writeLiveRoom(doc, "deck", deck);
    const updates: Uint8Array[] = [];
    doc.on("update", (update: Uint8Array) => updates.push(update));
    writeLiveRoom(doc, "deck", structuredClone(deck));
    expect(updates).toHaveLength(0);
    const typed = structuredClone(deck);
    typed.slides[1]!.html = "<h1>Plans</h1><p>Starter, Team and Enterprise</p>";
    writeLiveRoom(doc, "deck", typed);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.byteLength).toBeLessThan(120);
    expect(contentOf<HtmlDeck>(doc, "deck")).toEqual(typed);
  });

  it("keeps both people's typing when they change different parts of the same slide", () => {
    const deck = htmlDeck();
    const [ada, grace] = twins("deck", deck);
    const fromAda = structuredClone(deck);
    fromAda.slides[1]!.html = "<h1>Our plans</h1><p>Starter and Team</p>";
    writeLiveRoom(ada, "deck", fromAda);
    const fromGrace = structuredClone(deck);
    fromGrace.slides[1]!.html = "<h1>Plans</h1><p>Starter and Team, billed yearly</p>";
    fromGrace.css = `${deck.css}p{font-size:40px}`;
    writeLiveRoom(grace, "deck", fromGrace);
    sync(ada, grace);
    const merged = contentOf<HtmlDeck>(ada, "deck");
    expect(merged).toEqual(contentOf<HtmlDeck>(grace, "deck"));
    expect(merged.slides[1]?.html).toBe("<h1>Our plans</h1><p>Starter and Team, billed yearly</p>");
    expect(merged.css.endsWith("p{font-size:40px}")).toBe(true);
  });

  it("keeps a slide's edits when someone else moves that slide at the same time", () => {
    const deck = presentation();
    const [ada, grace] = twins("presentation", deck);
    const moved = structuredClone(deck);
    moved.slides = [moved.slides[2]!, moved.slides[0]!, moved.slides[1]!];
    writeLiveRoom(ada, "presentation", moved);
    const edited = structuredClone(deck);
    edited.slides[2]!.title = "Thank you, Northwind";
    edited.slides[1]!.elements[0]!.frame.x = 120;
    writeLiveRoom(grace, "presentation", edited);
    const resized = structuredClone(moved);
    resized.slides[2]!.elements[0]!.frame.w = 520;
    writeLiveRoom(ada, "presentation", resized);
    sync(ada, grace);
    const merged = contentOf<Deck>(grace, "presentation");
    expect(idsOf(merged.slides)).toEqual(["s_close001", "s_title001", "s_bullet01"]);
    expect(merged.slides[0]?.title).toBe("Thank you, Northwind");
    expect(merged.slides[2]?.elements[0]?.frame).toMatchObject({ x: 120, w: 520 });
    expect(merged).toEqual(contentOf<Deck>(ada, "presentation"));
  });

  it("shows a slide once when two people move it to different places", () => {
    const deck = presentation();
    const [ada, grace] = twins("presentation", deck);
    const toStart = structuredClone(deck);
    toStart.slides = [toStart.slides[2]!, toStart.slides[0]!, toStart.slides[1]!];
    writeLiveRoom(ada, "presentation", toStart);
    const toMiddle = structuredClone(deck);
    toMiddle.slides = [toMiddle.slides[0]!, toMiddle.slides[2]!, toMiddle.slides[1]!];
    writeLiveRoom(grace, "presentation", toMiddle);
    sync(ada, grace);
    const merged = contentOf<Deck>(ada, "presentation");
    expect([...idsOf(merged.slides)].sort()).toEqual(["s_bullet01", "s_close001", "s_title001"]);
    expect(merged).toEqual(contentOf<Deck>(grace, "presentation"));
    const next = structuredClone(merged);
    next.slides.reverse();
    writeLiveRoom(ada, "presentation", next);
    expect(idsOf(contentOf<Deck>(ada, "presentation").slides)).toEqual(idsOf(next.slides));
  });

  it("merges two people changing different fields of the same shape", () => {
    const scene = board();
    const [ada, grace] = twins("board", scene);
    const movedBox = structuredClone(scene);
    movedBox.elements[0]!.x = 80;
    writeLiveRoom(ada, "board", movedBox);
    const paintedBox = structuredClone(scene);
    paintedBox.elements[0]!.backgroundColor = "#b2f2bb";
    paintedBox.elements.push(
      BoardScene.parse({
        ...emptyBoardScene(),
        elements: [{ id: "note2", type: "text", x: 0, y: 200, text: "Ask finance", originalText: "Ask finance" }],
      }).elements[0]!,
    );
    writeLiveRoom(grace, "board", paintedBox);
    sync(ada, grace);
    const merged = contentOf<BoardScene>(ada, "board");
    expect(merged.elements[0]).toMatchObject({ id: "box1", x: 80, backgroundColor: "#b2f2bb" });
    expect(idsOf(merged.elements)).toEqual(["box1", "label1", "arrow1", "oval1", "note2"]);
    expect(merged).toEqual(contentOf<BoardScene>(grace, "board"));
  });

  it("drops a screen one person deleted even while another was editing it", () => {
    const original = design();
    const [ada, grace] = twins("design", original);
    const removed = structuredClone(original);
    removed.frames = removed.frames.filter((frame) => frame.id !== "f_pay00001");
    writeLiveRoom(ada, "design", removed);
    const edited = structuredClone(original);
    edited.frames[2]!.html = "<button>Pay now</button>";
    edited.frames[1]!.name = "Our plans";
    writeLiveRoom(grace, "design", edited);
    sync(ada, grace);
    const merged = contentOf<Design>(grace, "design");
    expect(idsOf(merged.frames)).toEqual(["f_home0001", "f_plan0001"]);
    expect(merged.frames[1]?.name).toBe("Our plans");
    expect(merged).toEqual(contentOf<Design>(ada, "design"));
  });

  it("keeps two people's changes to different components of a design", () => {
    const original: Design = {
      ...design(),
      components: [
        { id: "c_button01", name: "Primary button", html: "<button>Save</button>" },
        { id: "c_header01", name: "Header", html: "<header>Plans</header>" },
      ],
    };
    const [ada, grace] = twins("design", original);
    const renamed = structuredClone(original);
    renamed.components![0]!.name = "Main button";
    writeLiveRoom(ada, "design", renamed);
    const restyled = structuredClone(original);
    restyled.components![1]!.html = '<header class="top">Plans</header>';
    writeLiveRoom(grace, "design", restyled);
    sync(ada, grace);
    const merged = contentOf<Design>(grace, "design");
    expect(merged.components?.map((component) => [component.name, component.html])).toEqual([
      ["Main button", "<button>Save</button>"],
      ["Header", '<header class="top">Plans</header>'],
    ]);
    expect(merged).toEqual(contentOf<Design>(ada, "design"));
  });

  it("puts any new order of slides into the room", () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const doc = new Y.Doc();
    let deck = htmlDeck();
    writeLiveRoom(doc, "deck", deck);
    for (let round = 0; round < 60; round += 1) {
      const slides = deck.slides.filter(() => random() > 0.25);
      const added = Math.floor(random() * 3);
      for (let count = 0; count < added; count += 1) {
        const id = `s_r${round}n${count}`;
        slides.splice(Math.floor(random() * (slides.length + 1)), 0, { id, html: id, notes: "", transition: "none" });
      }
      for (let swap = 0; swap < slides.length; swap += 1) {
        const other = Math.floor(random() * slides.length);
        [slides[swap], slides[other]] = [slides[other]!, slides[swap]!];
      }
      if (slides.length === 0) slides.push({ id: `s_only${round}`, html: "", notes: "", transition: "none" });
      deck = { ...deck, slides };
      writeLiveRoom(doc, "deck", deck);
      expect(idsOf(contentOf<HtmlDeck>(doc, "deck").slides)).toEqual(idsOf(slides));
    }
  });

  it("does not let a key in the room change the shape of what it reads", () => {
    const doc = new Y.Doc();
    writeLiveRoom(doc, "board", board());
    const appState = doc.getMap(liveRoomContentName).get("appState") as Y.Map<unknown>;
    appState.set("__proto__", { polluted: true });
    const room = readLiveRoom(doc);
    const read = room?.content.appState as Record<string, unknown>;
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype);
    expect(Object.hasOwn(read, "__proto__")).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("writes only what a screen changed since what it showed, and keeps what arrived meanwhile", () => {
    const [ada, grace] = twins("deck", htmlDeck());
    const shown = liveRoomSnapshot(grace);
    if (!shown) throw new Error("no live room");
    const before = shown.content as HtmlDeck;
    const meanwhile = contentOf<HtmlDeck>(ada, "deck");
    writeLiveRoom(ada, "deck", {
      ...meanwhile,
      slides: [
        ...meanwhile.slides
          .filter((slide) => slide.id !== "s_ask00001")
          .map((slide) =>
            slide.id === "s_plan0001" ? { ...slide, html: "<h1>Our plans</h1><p>Starter and Team</p>" } : slide,
          ),
        { id: "s_new00001", html: "<h1>Pricing</h1>", notes: "", transition: "none" },
      ],
    });
    sync(ada, grace);
    const [open, plan, ask] = before.slides;
    writeLiveRoomChange(grace, shown, {
      ...before,
      slides: [
        { ...ask!, notes: "Leave five minutes" },
        { ...open!, notes: "Start on time" },
        { ...plan!, html: "<h1>Plans</h1><p>Starter and Team and Enterprise</p>" },
      ],
    });
    sync(ada, grace);
    const merged = contentOf<HtmlDeck>(ada, "deck");
    expect(idsOf(merged.slides)).toEqual([open!.id, "s_plan0001", "s_new00001"]);
    expect(merged.slides[0]?.notes).toBe("Start on time");
    expect(merged.slides[1]?.html).toBe("<h1>Our plans</h1><p>Starter and Team and Enterprise</p>");
    expect(contentOf<HtmlDeck>(grace, "deck")).toEqual(merged);
  });

  it("moves a slide a screen moved without undoing the slides others added around it", () => {
    const [ada, grace] = twins("deck", htmlDeck());
    const shown = liveRoomSnapshot(grace);
    if (!shown) throw new Error("no live room");
    const before = shown.content as HtmlDeck;
    const meanwhile = contentOf<HtmlDeck>(ada, "deck");
    writeLiveRoom(ada, "deck", {
      ...meanwhile,
      slides: [...meanwhile.slides, { id: "s_new00001", html: "<h1>Pricing</h1>", notes: "", transition: "none" }],
    });
    sync(ada, grace);
    const [open, plan, ask] = before.slides;
    writeLiveRoomChange(grace, shown, { ...before, slides: [ask!, open!, plan!] });
    sync(ada, grace);
    expect(idsOf(contentOf<HtmlDeck>(ada, "deck").slides)).toEqual([ask!.id, open!.id, plan!.id, "s_new00001"]);
  });

  it("puts typing inside a repeated paragraph into the paragraph the screen showed", () => {
    const paragraph = "<p>The same paragraph, again.</p>";
    const deck = htmlDeck();
    const html = `${paragraph}${paragraph}${paragraph}<p>End</p>`;
    const [ada, grace] = twins("deck", {
      ...deck,
      slides: deck.slides.map((slide, at) => (at === 0 ? { ...slide, html } : slide)),
    });
    const shown = liveRoomSnapshot(grace);
    if (!shown) throw new Error("no live room");
    const before = shown.content as HtmlDeck;
    const meanwhile = contentOf<HtmlDeck>(ada, "deck");
    writeLiveRoom(ada, "deck", {
      ...meanwhile,
      slides: meanwhile.slides.map((slide, at) =>
        at === 0 ? { ...slide, html: `<h1>Title</h1>${html}<p>Footer</p>` } : slide,
      ),
    });
    sync(ada, grace);
    const edited = `${paragraph}${paragraph}<p>The same paragraph, again. Edited.</p><p>End</p>`;
    writeLiveRoomChange(grace, shown, {
      ...before,
      slides: before.slides.map((slide, at) => (at === 0 ? { ...slide, html: edited } : slide)),
    });
    sync(ada, grace);
    expect(contentOf<HtmlDeck>(ada, "deck").slides[0]?.html).toBe(`<h1>Title</h1>${edited}<p>Footer</p>`);
  });

  it("gives each snapshot its own copy, so changing what it shows is still a change", () => {
    const doc = new Y.Doc();
    writeLiveRoom(doc, "deck", htmlDeck());
    const shown = liveRoomSnapshot(doc);
    if (!shown) throw new Error("no live room");
    const content = shown.content as HtmlDeck;
    content.slides[0]!.notes = "Edited in place";
    const next = writeLiveRoomChange(doc, shown, content);
    expect(contentOf<HtmlDeck>(doc, "deck").slides[0]?.notes).toBe("Edited in place");
    expect((next?.content as HtmlDeck | undefined)?.slides[0]?.notes).toBe("Edited in place");
  });
});
