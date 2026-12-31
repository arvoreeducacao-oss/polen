import { describe, expect, it } from "vitest";
import { askTitle } from "./ask-title.ts";

const heading = { title: "Allow this?", subtitle: "Create a page in the wiki" };

describe("askTitle", () => {
  it("asks about the mail by the person who gets it", () => {
    expect(askTitle({}, { kind: "email", to: "Dana Reyes", subject: "Quote" }, heading)).toEqual({
      key: "phoneScreens.agent.ask.emailTo",
      vars: { to: "Dana Reyes" },
    });
    expect(askTitle({}, { kind: "email", to: null, subject: "Quote" }, heading)).toEqual({
      key: "phoneScreens.agent.ask.email",
    });
  });

  it("names the channel instead of its id", () => {
    const place = { connector: "slack", channelId: "C042", name: "#events" };
    expect(askTitle({ place }, { kind: "message", to: "C042", subject: null }, heading)).toEqual({
      key: "phoneScreens.agent.ask.messageTo",
      vars: { to: "#events" },
    });
  });

  it("uses the name of the event, and the request itself for everything else", () => {
    expect(askTitle({}, { kind: "event", to: null, subject: "Venue visit" }, heading)).toEqual({
      text: "Venue visit",
    });
    expect(askTitle({}, { kind: "other", to: null, subject: "Page" }, heading)).toEqual({
      text: "Create a page in the wiki",
    });
    expect(askTitle({}, { kind: "other", to: null, subject: null }, { title: "Allow this?", subtitle: null })).toEqual({
      text: "Allow this?",
    });
  });
});
