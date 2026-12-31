import { describe, expect, it } from "vitest";
import { MemoryPersonStore, emptyPersonState, type PersonState, type PersonStore } from "./push/store.ts";
import {
  SessionBook,
  addSession,
  describeAgent,
  newSessionId,
  sessionLimit,
  withoutAnyAccess,
  withoutSession,
} from "./sessions.ts";
import { iphoneAgent } from "./testing/sessions.ts";

const computer = "moss-ada";
const session = (id = newSessionId()) => ({
  id,
  createdAt: "2026-11-25T10:00:00.000Z",
  lastSeenAt: "2026-11-25T10:00:00.000Z",
  ...describeAgent(iphoneAgent),
});
const subscription = (name: string, sessionId?: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) },
  ...(sessionId ? { sessionId } : {}),
});

class FlakyStore implements PersonStore {
  readonly inner = new MemoryPersonStore();
  down = false;
  reads = 0;
  async read(name: string): Promise<PersonState> {
    this.reads += 1;
    if (this.down) throw new Error("unavailable");
    return this.inner.read(name);
  }
  async update(name: string, change: (state: PersonState) => PersonState): Promise<PersonState> {
    return this.inner.update(name, change);
  }
}

describe("web sessions", () => {
  it("names a browser by its device and browser, without keeping the raw user agent", () => {
    expect(describeAgent(iphoneAgent)).toEqual({ agent: "iPhone · Safari", os: "iOS", mobile: true });
    expect(
      describeAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0",
      ),
    ).toEqual({ agent: "Windows PC · Edge", os: "Windows", mobile: false });
    expect(describeAgent(undefined)).toEqual({ agent: "Browser", os: null, mobile: false });
    expect(describeAgent("x".repeat(5000)).agent.length).toBeLessThanOrEqual(80);
    expect(newSessionId()).toMatch(/^ses_[a-z0-9]{24}$/);
  });

  it("keeps the newest sessions, and drops a session's notifications with it", () => {
    let state = emptyPersonState();
    const ids = Array.from({ length: sessionLimit + 2 }, () => newSessionId());
    for (const id of ids) state = addSession(state, session(id));
    expect(state.sessions.map((item) => item.id)).toEqual(ids.slice(2));
    const kept = ids.at(-1) ?? "";
    const gone = ids.at(-2) ?? "";
    state = { ...state, subscriptions: [subscription("kept", kept), subscription("gone", gone), subscription("old")] };
    const after = withoutSession(state, gone);
    expect(after.sessions.map((item) => item.id)).not.toContain(gone);
    expect(after.subscriptions.map((item) => item.endpoint)).toEqual([
      subscription("kept").endpoint,
      subscription("old").endpoint,
    ]);
    expect(withoutAnyAccess(after)).toMatchObject({ sessions: [], subscriptions: [], devices: [], pendingLinks: [] });
  });

  it("takes a session another replica just created, and asks the store once about a session it does not hold", async () => {
    const store = new FlakyStore();
    const here = new SessionBook({ store, freshMs: 1000, now: () => 0 });
    const elsewhere = new SessionBook({ store, freshMs: 1000, now: () => 0 });
    const known = newSessionId();
    await store.update(computer, (state) => addSession(state, session(known)));
    expect(await here.valid(computer, known)).toBe(true);

    const created = newSessionId();
    elsewhere.remember(computer, await store.update(computer, (state) => addSession(state, session(created))));
    expect(await here.valid(computer, created)).toBe(true);

    const reads = store.reads;
    const unknown = newSessionId();
    expect(await here.valid(computer, unknown)).toBe(false);
    expect(await here.valid(computer, unknown)).toBe(false);
    expect(await here.valid(computer, known)).toBe(true);
    expect(store.reads).toBe(reads + 1);
  });

  it("checks a session against the store, trusts a fresh answer and refuses when it cannot tell", async () => {
    const store = new FlakyStore();
    let now = 0;
    const book = new SessionBook({ store, freshMs: 1000, now: () => now });
    const id = newSessionId();
    await store.update(computer, (state) => addSession(state, session(id)));
    expect(await book.valid(computer, id)).toBe(true);
    expect(await book.valid(computer, newSessionId())).toBe(false);

    await store.update(computer, (state) => withoutSession(state, id));
    expect(await book.valid(computer, id)).toBe(true);
    now = 1500;
    expect(await book.valid(computer, id)).toBe(false);

    const back = newSessionId();
    book.remember(computer, await store.update(computer, (state) => addSession(state, session(back))));
    store.down = true;
    now = 5000;
    expect(await book.valid(computer, back)).toBe(true);
    now = 1500 + 1000 * 31;
    expect(await book.valid(computer, back)).toBe(false);
    expect(await book.valid("moss-unknown", back)).toBe(false);

    store.down = false;
    book.remember(computer, await store.update(computer, (state) => ({ ...state, blocked: true })));
    expect(await book.valid(computer, back)).toBe(false);
  });

  it("asks the store again behind an answer that is half way old, so nobody waits for a slow store", async () => {
    const inner = new MemoryPersonStore();
    let answer = () => undefined as void;
    let slow: Promise<void> | null = null;
    let reads = 0;
    const store: PersonStore = {
      read: async (name) => {
        reads += 1;
        const state = await inner.read(name);
        await slow;
        return state;
      },
      update: (name, change) => inner.update(name, change),
    };
    let now = 0;
    const book = new SessionBook({ store, freshMs: 1000, now: () => now });
    const id = newSessionId();
    await store.update(computer, (state) => addSession(state, session(id)));
    expect(await book.valid(computer, id)).toBe(true);

    slow = new Promise((resolve) => (answer = resolve));
    now = 600;
    expect(await book.valid(computer, id)).toBe(true);
    expect(await book.valid(computer, id)).toBe(true);
    expect(reads).toBe(2);
    answer();
    await new Promise((resolve) => setImmediate(resolve));
    now = 1500;
    expect(await book.valid(computer, id)).toBe(true);
    expect(reads).toBe(3);
  });

  it("counts the age of an answer from when it was asked, and never puts an old one over a newer write", async () => {
    const inner = new MemoryPersonStore();
    let answer = () => undefined as void;
    let slow: Promise<void> | null = null;
    const store: PersonStore = {
      read: async (name) => {
        const state = await inner.read(name);
        await slow;
        return state;
      },
      update: (name, change) => inner.update(name, change),
    };
    let now = 0;
    const book = new SessionBook({ store, freshMs: 1000, now: () => now });
    const id = newSessionId();
    await store.update(computer, (state) => addSession(state, session(id)));
    expect(await book.valid(computer, id)).toBe(true);

    slow = new Promise((resolve) => (answer = resolve));
    now = 600;
    expect(await book.valid(computer, id)).toBe(true);
    now = 700;
    book.remember(computer, await store.update(computer, (state) => withoutSession(state, id)));
    answer();
    await new Promise((resolve) => setImmediate(resolve));
    expect(await book.valid(computer, id)).toBe(false);
  });

  it("keeps the answer asked last when everything happens within the same millisecond", async () => {
    const inner = new MemoryPersonStore();
    const answers: Array<() => void> = [];
    let held = false;
    const store: PersonStore = {
      read: async (name) => {
        const state = await inner.read(name);
        if (held) await new Promise<void>((resolve) => answers.push(resolve));
        return state;
      },
      update: (name, change) => inner.update(name, change),
    };
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const book = new SessionBook({ store, freshMs: 1000, now: () => 0 });
    const revoked = newSessionId();
    const created = newSessionId();
    await store.update(computer, (state) => addSession(state, session(revoked)));

    held = true;
    const beforeSignOut = book.valid(computer, revoked);
    await settle();
    book.remember(computer, await store.update(computer, (state) => withoutSession(state, revoked)));
    answers.shift()?.();
    expect(await beforeSignOut).toBe(false);
    expect(await book.valid(computer, revoked)).toBe(false);

    const beforeSignIn = book.valid(computer, newSessionId());
    await settle();
    await store.update(computer, (state) => addSession(state, session(created)));
    const afterSignIn = book.valid(computer, created);
    await settle();
    answers.shift()?.();
    expect(await beforeSignIn).toBe(false);
    answers.shift()?.();
    expect(await afterSignIn).toBe(true);
    expect(await book.valid(computer, created)).toBe(true);
  });
});
