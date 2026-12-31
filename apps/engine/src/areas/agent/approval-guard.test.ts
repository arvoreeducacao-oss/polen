import { describe, expect, it } from "vitest";
import type { ApprovalRequest } from "../../approvals/service.ts";
import { agentActionNeedsOk, postPlaceOf } from "./approval-guard.ts";

function call(scopeKey: string, input: Record<string, unknown>): ApprovalRequest {
  return {
    conversationId: "conv_home",
    messageId: null,
    kind: "tool",
    title: scopeKey,
    detail: JSON.stringify(input, null, 2),
    source: "Slack",
    scopeKey,
    person: "allow",
  };
}

const self = ["iara@northwind.example.com"];

describe("what the personal agent always asks before doing", () => {
  it("asks before speaking for the person in a channel, as in the reply about the meeting reminder", () => {
    const reply = call("company-mcp:slack:slack_send_message", {
      channel_id: "C0FEEDBACK",
      thread_ts: "1797246649.762119",
      text: "Pode apagar o Lembrete 1h antes de reunião marcada",
    });
    expect(agentActionNeedsOk(reply, self)).toBe(true);
  });

  it("asks before mail to someone else, a comment, an invite and an approval", () => {
    expect(agentActionNeedsOk(call("mcp:gmail:send_message", { to: "ana@school.example.org" }), self)).toBe(true);
    expect(agentActionNeedsOk(call("mcp:docs:add_comment", { fileId: "f1", text: "ok" }), self)).toBe(true);
    expect(agentActionNeedsOk(call("mcp:calendar:invite_attendee", { email: "bo@x.example" }), self)).toBe(true);
    expect(agentActionNeedsOk(call("company-mcp:github:approve_pull_request", { number: 4 }), self)).toBe(true);
    expect(agentActionNeedsOk(call("mcp:crm:remove_contact", { id: 9 }), self)).toBe(true);
    expect(agentActionNeedsOk(call("mcp:calendar:accept_invitation", { eventId: "e1" }), self)).toBe(true);
    expect(agentActionNeedsOk(call("mcp:calendar:rsvp_event", { eventId: "e1" }), self)).toBe(true);
  });

  it("lets drafts, mail to the person alone and changes that can be undone go without a card", () => {
    expect(agentActionNeedsOk(call("mcp:gmail:create_draft", { to: "ana@school.example.org" }), self)).toBe(false);
    expect(agentActionNeedsOk(call("mcp:gmail:send_message", { to: "Iara <IARA@northwind.example.com>" }), self)).toBe(
      false,
    );
    expect(agentActionNeedsOk(call("mcp:gmail:modify_labels", { add: ["Done"] }), self)).toBe(false);
    expect(agentActionNeedsOk(call("mcp:calendar:update_event", { id: "e1" }), self)).toBe(false);
  });

  it("only looks at app tools", () => {
    expect(agentActionNeedsOk({ ...call("command:rm", {}), kind: "command" }, self)).toBe(false);
  });
});

describe("the channel a post goes to", () => {
  it("reads the channel of a post or a thread reply, by id or by name", () => {
    expect(
      postPlaceOf(
        call("company-mcp:slack:slack_send_message", { channel_id: "C0RELEASES", text: "Release notes are out" }),
      ),
    ).toEqual({ connector: "company-mcp:slack", channelId: "C0RELEASES", name: null });
    expect(
      postPlaceOf(call("mcp:con_chat:reply_to_thread", { channel: "#releases", thread_ts: "1797246649.762119" })),
    ).toEqual({ connector: "mcp:con_chat", channelId: "releases", name: "releases" });
    expect(
      postPlaceOf(
        call("mcp:con_chat:send_image", { target: "C0RELEASES", target_type: "channel", file_path: "a.png" }),
      ),
    ).toEqual({ connector: "mcp:con_chat", channelId: "C0RELEASES", name: null });
  });

  it("offers no channel for a direct message, mail, an invite, a reaction or what cannot be undone", () => {
    expect(postPlaceOf(call("company-mcp:slack:slack_send_message", { user: "U0ANA", text: "oi" }))).toBeNull();
    expect(postPlaceOf(call("mcp:gmail:send_message", { to: "ana@school.example.org" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:invite_to_channel", { channel_id: "C0RELEASES", users: "U0ANA" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:add_reaction", { channel_id: "C0RELEASES", name: "eyes" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:delete_message", { channel_id: "C0RELEASES", ts: "1" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:post_draft", { channel_id: "C0RELEASES", text: "oi" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:send_message", { text: "oi" }))).toBeNull();
    expect(postPlaceOf(call("mcp:chat:send_image", { target: "U0ANA", target_type: "user" }))).toBeNull();
    expect(postPlaceOf({ ...call("command:post", { channel_id: "C0RELEASES" }), kind: "command" })).toBeNull();
  });
});
