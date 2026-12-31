import { afterEach, describe, expect, it } from "vitest";
import { deriveServiceKey } from "@polen/identity";
import { deviceHeaders, signDeviceCall, type ServiceName } from "@polen/identity/device";
import { notificationsPath, orgAgentCallPath, type OrgAgentCall, type ServiceNotification } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

type Sent = { method: string; url: string; authorization: string | null; body: Record<string, unknown> };

async function setup(options: { answer?: () => Promise<Response>; mail?: boolean } = {}) {
  const sent: Sent[] = [];
  const lines: string[] = [];
  let tokens = 0;
  const org = await openTestOrg({
    people: ["iara", "caio", "rafael"],
    outsiders: ["mallory"],
    mail: options.mail ?? false,
    phoneNotices: {
      fetch: async (input, init) => {
        sent.push({
          method: String(init?.method),
          url: String(input),
          authorization: new Headers(init?.headers).get("authorization"),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        });
        return options.answer ? options.answer() : new Response(null, { status: 202 });
      },
      readToken: async () => `token-${(tokens += 1)}\n`,
      log: (line) => lines.push(line),
    },
  });
  orgs.push(org);
  for (const who of ["iara", "caio", "rafael"]) await org.call(who, "GET", "/me");
  await org.call("iara", "PUT", "/me/notifications", { locale: "pt-BR" });
  const signed = (target: string, payload: unknown, service: ServiceName) => {
    const body = JSON.stringify(payload);
    return org.request(target, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        ...deviceHeaders(
          signDeviceCall({
            key: deriveServiceKey(org.master, service),
            device: { kind: "service", name: service },
            method: "POST",
            target,
            body,
          }),
        ),
      },
    });
  };
  const post = async (event: ServiceNotification, service: ServiceName) => {
    const response = await signed(notificationsPath, event, service);
    await org.phoneNotices?.settled();
    return response;
  };
  const call = (wanted: OrgAgentCall, service: ServiceName = "gateway") => signed(orgAgentCallPath, wanted, service);
  return { org, post, call, sent, lines };
}

const waiting: ServiceNotification = {
  kind: "computer_notice",
  computer: "moss-iara",
  event: "approval_waiting",
  reference: "apr_northwind",
  path: "/c/chat_1",
};
const rafael = { email: "rafael@northwind.example.com", name: "Rafael Lima" };
const item = { id: "chat12345", title: "Churn by plan", kind: "conversation" as const };

describe("notices to the company's phone app", () => {
  it("tell the computer's owner, in their language, with a token read for each notice", async () => {
    const { post, sent } = await setup();
    expect((await post(waiting, "gateway")).status).toBe(202);
    await post({ ...waiting, computer: "moss-caio", event: "task_finished", reference: "run_1" }, "gateway");
    await post({ ...waiting, computer: "moss-caio", event: "task_failed", reference: "run_2" }, "gateway");
    expect(sent).toEqual([
      {
        method: "POST",
        url: "http://notices.northwind.test:3001/v1/notices",
        authorization: "Bearer token-1",
        body: {
          id: "approval_waiting:apr_northwind",
          to: ["iara@northwind.example.com"],
          title: `O ${brand.name} precisa do seu ok`,
          body: "Um pedido espera a sua resposta.",
          url: "https://polen.northwind.example.com/c/chat_1",
        },
      },
      {
        method: "POST",
        url: "http://notices.northwind.test:3001/v1/notices",
        authorization: "Bearer token-2",
        body: {
          id: "task_finished:run_1",
          to: ["caio@northwind.example.com"],
          title: "Task finished",
          body: "Open it to see the result.",
          url: "https://polen.northwind.example.com/c/chat_1",
        },
      },
      expect.objectContaining({ body: expect.objectContaining({ id: "task_failed:run_2", title: "Task failed" }) }),
    ]);
  });

  it("reach only active people of the company, and only when the gateway signs for a computer", async () => {
    const { org, post, sent } = await setup();
    await post({ ...waiting, computer: "moss-mallory" }, "gateway");
    await post({ ...waiting, computer: "moss-nobody" }, "gateway");
    expect((await post(waiting, "drive")).status).toBe(403);
    await org.database.query("UPDATE org_people SET active = false WHERE email = 'iara@northwind.example.com'");
    await post(waiting, "gateway");
    expect(sent).toEqual([]);
  });

  it("say that someone mentioned or answered the person, without the name, the title or the author's own copy", async () => {
    const { post, sent } = await setup();
    await post(
      {
        kind: "drive_comment",
        actor: rafael,
        item,
        commentId: "comment1234",
        recipients: [
          { email: "Iara@northwind.example.com", reason: "mention" },
          { email: "caio@northwind.example.com", reason: "reply" },
          { email: rafael.email, reason: "reply" },
        ],
      },
      "drive",
    );
    await post(
      { kind: "drive_mention", actor: rafael, item, version: 3, recipients: ["caio@northwind.example.com"] },
      "drive",
    );
    expect(sent.map(({ body }) => [body.id, body.to, body.title])).toEqual([
      ["drive_comment:comment1234", ["iara@northwind.example.com"], "Mencionaram você"],
      ["drive_comment:comment1234", ["caio@northwind.example.com"], "New reply to your comment"],
      ["drive_mention:chat12345:3", ["caio@northwind.example.com"], "Someone mentioned you"],
    ]);
    expect(new Set(sent.map(({ body }) => body.url))).toEqual(
      new Set(["https://polen.northwind.example.com/drive/i/chat12345"]),
    );
    expect(JSON.stringify(sent)).not.toMatch(/Rafael|Churn/);
  });

  it("stay quiet for the events that only go by e-mail", async () => {
    const { post, sent } = await setup({ mail: true });
    const response = await post(
      { kind: "drive_shared", actor: rafael, item, role: "viewer", recipients: ["caio@northwind.example.com"] },
      "drive",
    );
    expect(await response.json()).toEqual({ queued: 1 });
    expect(sent).toEqual([]);
  });

  it("never fail or delay the event when the notice service is down or refuses", async () => {
    const refused = await setup({ answer: async () => new Response(null, { status: 401 }) });
    expect((await refused.post(waiting, "gateway")).status).toBe(202);
    expect(refused.lines).toEqual(["polen-org: the notice service refused a phone notice (401)"]);
    const down = await setup({
      answer: async () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
    expect((await down.post(waiting, "gateway")).status).toBe(202);
    expect(down.lines).toEqual(["polen-org: the notice service did not take a phone notice"]);
  });
});

describe("a call the agent makes", () => {
  const id = "c".repeat(22);
  const line = { url: "wss://polen.northwind.example.com/gateway/agent-call", token: "sealed-pass" };
  const ringing: OrgAgentCall = {
    do: "ring",
    computer: "moss-iara",
    id,
    topic: "a proposta vence às 11h",
    path: "/agents/voice?say=msg_1",
    line,
  };
  const rang = (...emails: string[]) => ({ answer: async () => Response.json({ ringing: emails }, { status: 202 }) });

  it("rings the owner's phone, in their language, with the line the gateway made", async () => {
    const { call, sent } = await setup(rang("iara@northwind.example.com"));
    expect(await (await call(ringing)).json()).toEqual({ ringing: true });
    expect(sent).toEqual([
      {
        method: "POST",
        url: "http://notices.northwind.test:3001/v1/calls",
        authorization: "Bearer token-1",
        body: {
          id: `agent_call:moss-iara:${id}`,
          to: [
            {
              email: "iara@northwind.example.com",
              title: "Seu agente",
              subtitle: "a proposta vence às 11h",
              url: "https://polen.northwind.example.com/agents/voice?say=msg_1",
              line: { kind: "socket", ...line },
            },
          ],
        },
      },
    ]);
  });

  it("stops the phone that still rings, and only for the computer that called", async () => {
    const { call, sent } = await setup({ answer: async () => new Response(null, { status: 204 }) });
    await call({ do: "stop", computer: "moss-iara", id });
    expect(sent.map(({ method, url, body }) => [method, url, body])).toEqual([
      [
        "DELETE",
        `http://notices.northwind.test:3001/v1/calls/${encodeURIComponent(`agent_call:moss-iara:${id}`)}`,
        { reason: "gone" },
      ],
    ]);
  });

  it("says that no phone rang when there is none, when the service fails or when the person left", async () => {
    const nobody = await setup(rang());
    expect(await (await nobody.call(ringing)).json()).toEqual({ ringing: false });
    const down = await setup({ answer: async () => new Response(null, { status: 503 }) });
    expect(await (await down.call(ringing)).json()).toEqual({ ringing: false });
    const gone = await setup(rang("iara@northwind.example.com"));
    await gone.org.database.query("UPDATE org_people SET active = false WHERE email = 'iara@northwind.example.com'");
    expect(await (await gone.call(ringing)).json()).toEqual({ ringing: false });
    expect(gone.sent).toEqual([]);
  });

  it("comes only from the gateway", async () => {
    const { call, sent } = await setup(rang("iara@northwind.example.com"));
    expect((await call(ringing, "drive")).status).toBe(401);
    expect(sent).toEqual([]);
  });

  it("leaves a notice that calls back when nobody answered, with the topic only in its private part", async () => {
    const { post, sent } = await setup();
    await post(
      {
        kind: "computer_notice",
        computer: "moss-iara",
        event: "agent_called",
        reference: "agent_msg_1",
        path: "/agents",
        about: "a proposta vence às 11h",
        callBack: "/agents/voice?say=msg_1",
      },
      "gateway",
    );
    expect(sent[0]?.body).toEqual({
      id: "agent_called:agent_msg_1",
      to: ["iara@northwind.example.com"],
      title: "Seu agente ligou",
      body: "Abra para ver do que ele precisa.",
      url: "https://polen.northwind.example.com/agents",
      private: {
        title: "Seu agente ligou",
        body: "a proposta vence às 11h",
        actions: [
          {
            id: "call",
            label: "Ligar de volta",
            does: "open",
            icon: "call",
            url: "https://polen.northwind.example.com/agents/voice?say=msg_1",
          },
        ],
      },
    });
  });
});
