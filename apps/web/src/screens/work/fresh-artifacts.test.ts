import { describe, expect, it } from "vitest";
import type { Message, MessagePart } from "@polen/shared";
import { watchArtifacts } from "./fresh-artifacts.ts";

const plan: MessagePart = {
  type: "artifact",
  artifactId: "art_plan",
  version: 1,
  title: "Northwind launch plan",
  kind: "document",
};

const message = (id: string, role: Message["role"], status: Message["status"], parts: MessagePart[]): Message => ({
  id,
  conversationId: "chat_1",
  role,
  parts,
  model: null,
  modelLabel: null,
  connectionLabel: null,
  status,
  errorCode: null,
  usage: null,
  compareGroup: null,
  chosen: null,
  feedback: null,
  createdAt: "2026-11-26T10:00:00Z",
});

const ask = message("msg_user", "user", "done", [{ type: "text", text: "Write the launch plan." }]);
const writing = (status: Message["status"], parts: MessagePart[] = []) =>
  message("msg_reply", "assistant", status, [{ type: "text", text: "Here it is." }, ...parts]);

const opened = (result: ReturnType<typeof watchArtifacts>) => result.fresh.map((entry) => entry.part.artifactId);

const drew = (screen: string, version: number): MessagePart => ({
  type: "screens",
  itemId: "prop_home",
  proposal: "calmer-home",
  title: "A calmer home",
  file: "Student app",
  screen,
  version,
});

describe("watchArtifacts with Screens", () => {
  it("opens each screen the model draws in a live reply, once, and leaves earlier turns closed", () => {
    const shown = (result: ReturnType<typeof watchArtifacts>) =>
      result.freshScreens.map((entry) => `${entry.part.screen}/v${entry.part.version}`);
    const first = watchArtifacts([ask, writing("streaming", [drew("home", 1)])], null);
    expect(shown(first)).toEqual(["home/v1"]);
    const second = watchArtifacts([ask, writing("streaming", [drew("home", 1), drew("home", 2)])], first.watch);
    expect(shown(second)).toEqual(["home/v2"]);
    expect(shown(watchArtifacts([ask, writing("done", [drew("home", 2)])], second.watch))).toEqual([]);
    expect(shown(watchArtifacts([ask, writing("done", [drew("home", 1)])], null))).toEqual([]);
  });
});

describe("watchArtifacts", () => {
  it("opens an artifact that arrived before the panel mounted, while the turn still runs", () => {
    expect(opened(watchArtifacts([ask, writing("streaming", [plan])], null))).toEqual(["art_plan"]);
  });

  it("opens an artifact whose turn ended in the same update that brought it", () => {
    const mounted = watchArtifacts([ask, writing("streaming")], null);
    expect(opened(mounted)).toEqual([]);
    expect(opened(watchArtifacts([ask, writing("done", [plan])], mounted.watch))).toEqual(["art_plan"]);
  });

  it("opens an artifact from a reply that appeared already finished", () => {
    const mounted = watchArtifacts([ask], null);
    expect(opened(watchArtifacts([ask, writing("done", [plan])], mounted.watch))).toEqual(["art_plan"]);
  });

  it("opens the first reply of a chat started from the home screen, even when it already ended", () => {
    expect(opened(watchArtifacts([ask, writing("done", [plan])], null, true))).toEqual(["art_plan"]);
  });

  it("leaves the artifacts of earlier turns closed when a chat opens", () => {
    expect(opened(watchArtifacts([ask, writing("done", [plan])], null))).toEqual([]);
  });

  it("opens each version once, so closing the panel keeps it closed", () => {
    const first = watchArtifacts([ask, writing("streaming", [plan])], null);
    expect(opened(watchArtifacts([ask, writing("done", [plan])], first.watch))).toEqual([]);
  });
});
