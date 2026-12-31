import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import driveFetch from "../public/screens-viewer-host/drive-fetch.js?raw";
import liveStream from "../public/screens-viewer-host/live-stream.js?raw";
import ownFace from "../public/screens-viewer-host/own-face.js?raw";

const origin = "https://polen.example.com";
const base = "/api/drive/screens-view/file_01";
const location = { href: `${origin}/screens-viewer/?file=file_01`, origin };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-03T12:00:00Z"), toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

type Sent = { path: string; method: string; headers: Headers; signal: AbortSignal | null };
type Server = (path: string, init: RequestInit) => Promise<Response>;
type ViewerNote = { id: string; screen: string; kind: string; text: string; replyTo: string | null; at: string };

function viewerFetch(server: Server) {
  const sent: Sent[] = [];
  const window: { location: typeof location; fetch: (input: string, init?: RequestInit) => Promise<Response> } = {
    location,
    fetch: (input, init = {}) => {
      const url = new URL(input, origin);
      sent.push({
        path: url.pathname,
        method: init.method ?? "GET",
        headers: new Headers(init.headers),
        signal: init.signal ?? null,
      });
      return server(url.pathname, init);
    },
  };
  new Function("window", driveFetch)(window);
  return { fetch: window.fetch, sent };
}

function hanging(signal: AbortSignal | null | undefined): Promise<Response> {
  return new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
}

function note(id: string, text: string, replyTo: string | null = null): ViewerNote {
  return { id, screen: "cart", kind: "human", text, replyTo, at: new Date(Date.now()).toISOString() };
}

function listing(notes: ViewerNote[]): Response {
  return new Response(JSON.stringify(notes), {
    headers: { "content-type": "application/json", date: new Date(Date.now()).toUTCString() },
  });
}

function comment(text: string, replyTo: string | null = null): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ screen: "cart", version: 2, text, author: "Ada Lovelace", replyTo }),
  };
}

describe("comments sent from the canvas viewer", () => {
  it("leave the sending state with the saved comment when the answer to the send never comes", async () => {
    const saved: ViewerNote[] = [];
    const { fetch, sent } = viewerFetch(async (path, init) => {
      if (path === `${base}/api/comments` && init.method === "POST") {
        saved.push(note("note_new_00001", "Bigger"));
        return hanging(init.signal);
      }
      if (path === `${base}/api/comments/cart`) return listing(saved);
      throw new Error(`unexpected ${path}`);
    });

    const answer = fetch(`${base}/api/comments`, comment("Bigger"));
    await vi.advanceTimersByTimeAsync(6_000);
    const response = await answer;

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: "note_new_00001", text: "Bigger" });
    expect(sent[0]?.headers.get("x-polen")).toBe("1");
    expect(sent[0]?.signal?.aborted).toBe(true);
  });

  it("pass the server's own answer through, with the Drive's request header", async () => {
    const { fetch, sent } = viewerFetch(async () => Response.json(note("note_new_00001", "Bigger"), { status: 201 }));

    const response = await fetch(`${base}/api/comments`, comment("Bigger"));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: "note_new_00001" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers.get("x-polen")).toBe("1");
  });

  it("take the saved comment when the answer to the send fails, so trying again does not post it twice", async () => {
    const saved: ViewerNote[] = [];
    const { fetch } = viewerFetch(async (path, init) => {
      if (init.method === "POST") {
        saved.push(note("note_new_00001", "Done", "note_root_0001"));
        return Response.json({ error: "computer_unavailable" }, { status: 502 });
      }
      return listing(saved);
    });

    const response = await fetch(`${base}/api/comments`, comment("Done", "note_root_0001"));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: "note_new_00001", replyTo: "note_root_0001" });
  });

  it("hand the failure to the viewer when the comment was not saved, so it offers to try again", async () => {
    const { fetch } = viewerFetch(async (path, init) =>
      init.method === "POST" ? Response.json({ error: "computer_starting" }, { status: 503 }) : listing([]),
    );

    const answer = fetch(`${base}/api/comments`, comment("Bigger"));
    await vi.advanceTimersByTimeAsync(3_000);

    expect((await answer).status).toBe(503);
  });

  it("stop waiting for a send that never answers and never saved, so the viewer offers to try again", async () => {
    const { fetch, sent } = viewerFetch(async (path, init) =>
      init.method === "POST" ? hanging(init.signal) : listing([]),
    );

    const answer = fetch(`${base}/api/comments`, comment("Bigger"));
    const outcome = answer.then(
      () => "answered",
      () => "failed",
    );
    await vi.advanceTimersByTimeAsync(80_000);

    expect(await outcome).toBe("failed");
    expect(sent[0]?.signal?.aborted).toBe(true);
  });

  it("never take an older comment with the same words in the same thread for the one being sent", async () => {
    const saved: ViewerNote[] = [note("note_old_00001", "ok", "note_root_0001")];
    let posted = false;
    const { fetch } = viewerFetch(async (path, init) => {
      if (init.method === "POST") {
        posted = true;
        return hanging(init.signal);
      }
      return listing(saved);
    });

    await vi.advanceTimersByTimeAsync(60_000);
    const answer = fetch(`${base}/api/comments`, comment("ok", "note_root_0001"));
    let settled = false;
    void answer.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(posted).toBe(true);
    expect(settled).toBe(false);

    saved.push(note("note_new_00001", "ok", "note_root_0001"));
    await vi.advanceTimersByTimeAsync(4_000);

    expect(await (await answer).json()).toMatchObject({ id: "note_new_00001" });
  });

  it("leave other writes of the viewer alone, apart from the Drive's request header", async () => {
    const { fetch, sent } = viewerFetch(async () => Response.json({ resolved: true }));

    await fetch(`${base}/api/comments/note_root_0001/resolve`, { method: "POST", body: "{}" });
    await fetch(`${base}/api/comments/cart`);

    expect(sent.map((entry) => [entry.method, entry.path, entry.headers.get("x-polen")])).toEqual([
      ["POST", `${base}/api/comments/note_root_0001/resolve`, "1"],
      ["GET", `${base}/api/comments/cart`, null],
    ]);
  });
});

class BrowserEventSource extends EventTarget {
  static opened: BrowserEventSource[] = [];
  readyState = 0;
  closed = false;
  readonly url: string;

  constructor(url: string) {
    super();
    this.url = url;
    BrowserEventSource.opened.push(this);
  }

  close() {
    this.closed = true;
    this.readyState = 2;
  }

  send(type: string, data: string) {
    this.dispatchEvent(new MessageEvent(type, { data }));
  }

  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  giveUp() {
    this.readyState = 2;
    this.dispatchEvent(new Event("error"));
  }
}

type SourceClass = new (url: string) => EventTarget & { readyState: number; close: () => void };

function viewerEventSource(): SourceClass {
  BrowserEventSource.opened = [];
  const window = { location, EventSource: BrowserEventSource as unknown as SourceClass };
  new Function("window", liveStream)(window);
  return window.EventSource;
}

describe("the canvas viewer's live channel", () => {
  it("opens again after the browser gives up on it, and keeps the viewer's listeners", async () => {
    const Source = viewerEventSource();
    const stream = new Source(`${base}/api/live?id=tab_1&name=Ada`);
    const snapshots: string[] = [];
    stream.addEventListener("snapshot", (event) => snapshots.push((event as MessageEvent<string>).data));
    const first = BrowserEventSource.opened[0];
    first?.open();
    first?.send("snapshot", "before");

    first?.giveUp();
    expect(BrowserEventSource.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);

    const second = BrowserEventSource.opened[1];
    expect(first?.closed).toBe(true);
    expect(second?.url).toBe(`${origin}${base}/api/live?id=tab_1&name=Ada`);
    second?.open();
    second?.send("snapshot", "after");
    first?.send("snapshot", "stale");
    expect(snapshots).toEqual(["before", "after"]);
    expect(stream.readyState).toBe(1);
  });

  it("waits longer after each failed try, up to half a minute", async () => {
    const Source = viewerEventSource();
    new Source(`${base}/api/live?id=tab_1`);
    const waits: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      BrowserEventSource.opened.at(-1)?.giveUp();
      const before = BrowserEventSource.opened.length;
      let waited = 0;
      while (BrowserEventSource.opened.length === before) {
        await vi.advanceTimersByTimeAsync(1_000);
        waited += 1_000;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it("opens again when the channel goes quiet, as a connection that died without a word does", async () => {
    const Source = viewerEventSource();
    new Source(`${base}/api/live?id=tab_1`);
    const first = BrowserEventSource.opened[0];
    first?.open();
    await vi.advanceTimersByTimeAsync(30_000);
    first?.send("ping", "{}");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(BrowserEventSource.opened).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(16_000);
    expect(first?.closed).toBe(true);
    expect(BrowserEventSource.opened).toHaveLength(2);
  });

  it("stays closed once the viewer closes it", async () => {
    const Source = viewerEventSource();
    const stream = new Source(`${base}/api/live?id=tab_1`);
    BrowserEventSource.opened[0]?.giveUp();
    stream.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(BrowserEventSource.opened).toHaveLength(1);
    expect(stream.readyState).toBe(2);
  });

  it("leaves every other event stream to the browser", () => {
    const Source = viewerEventSource();
    expect(new Source("/api/conversations/chat_1/stream")).toBeInstanceOf(BrowserEventSource);
    expect(new Source("https://elsewhere.example.com/api/drive/screens-view/file_01/api/live")).toBeInstanceOf(
      BrowserEventSource,
    );
  });
});

class PageElement {
  readonly id: string;
  readonly parent: PageElement | null;

  constructor(id: string, parent: PageElement | null = null) {
    this.id = id;
    this.parent = parent;
  }

  closest(selector: string): PageElement | null {
    if (selector === `#${this.id}`) return this;
    return this.parent ? this.parent.closest(selector) : null;
  }
}

class Face extends PageElement {
  tabIndex = 0;
  style = { cursor: "pointer" };
  title = "Your name on comments";
  textContent = "";
}

function viewerPage() {
  const capture: ((event: unknown) => void)[] = [];
  const watchers: (() => void)[] = [];
  const face = new Face("me");
  const window = {
    addEventListener: (type: string, listener: (event: unknown) => void, options: unknown) => {
      if (type === "click" && options === true) capture.push(listener);
    },
  };
  const document = {
    readyState: "interactive",
    querySelector: (selector: string) => (selector === "#me" ? face : null),
    addEventListener: () => undefined,
  };
  class Observer {
    constructor(callback: () => void) {
      watchers.push(callback);
    }
    observe() {}
  }
  new Function("window", "document", "MutationObserver", ownFace)(window, document, Observer);
  const click = (target: PageElement) => {
    let stopped = false;
    const event = {
      target,
      preventDefault: () => undefined,
      stopPropagation: () => (stopped = true),
      stopImmediatePropagation: () => (stopped = true),
    };
    for (const listener of capture) listener(event);
    return { reachesViewer: !stopped };
  };
  const signIn = (name: string) => {
    face.title = "Sign out";
    face.textContent = name;
    for (const watcher of watchers) watcher();
  };
  return { face, click, signIn };
}

describe("the person's own face in the canvas viewer", () => {
  it("does not sign the person out inside the frame, while the others' faces still follow them", () => {
    const page = viewerPage();
    const photo = new PageElement("photo", page.face);
    const otherFace = new PageElement("presence", new PageElement("people"));

    expect(page.click(photo).reachesViewer).toBe(false);
    expect(page.click(page.face).reachesViewer).toBe(false);
    expect(page.click(otherFace).reachesViewer).toBe(true);
  });

  it("shows the person's name instead of a sign out hint, and is not a button to tab to", () => {
    const page = viewerPage();
    page.signIn("Ada Lovelace");

    expect(page.face.title).toBe("Ada Lovelace");
    expect(page.face.tabIndex).toBe(-1);
    expect(page.face.style.cursor).toBe("default");
  });
});
