import { afterEach, describe, expect, it } from "vitest";
import type { Database } from "@polen/service";
import { openMigratedDatabase } from "@polen/service/testing";
import type {
  DriveSlackAccessAnswer,
  DriveSlackAccessRequest,
  DriveSlackGrantAnswer,
  DriveSlackGrantRequest,
  MailLocale,
} from "@polen/shared";
import { migrateOrg } from "../migrations.ts";
import type { SlackDriveAccess } from "./drive-access.ts";
import { SlackLinkAccess, dismissActionId, grantActionIds, linkTargets, type SlackLinkApp } from "./link-access.ts";

const databases: Database[] = [];

afterEach(async () => {
  for (const database of databases.splice(0)) await database.close();
});

const app: SlackLinkApp = { botToken: "xoxb-northwind", teamId: "T0NORTH", botUserId: "U0BOT" };
const publicUrl = "https://assistant.northwind.example.com";
const responseUrl = "https://hooks.slack.com/actions/T0NORTH/1/abc";

const users = [
  { id: "U0ADA", team_id: "T0NORTH", profile: { email: "ada@northwind.example.com", display_name: "Ada" } },
  { id: "U0GRACE", team_id: "T0NORTH", profile: { email: "grace@northwind.example.com", display_name: "Grace" } },
  { id: "U0LIN", team_id: "T0NORTH", profile: { email: "lin@northwind.example.com", display_name: "Lin" } },
  {
    id: "U0GUEST",
    team_id: "T0NORTH",
    is_restricted: true,
    profile: { email: "gus@partner.example.com", display_name: "Gus" },
  },
  { id: "U0BOT", team_id: "T0NORTH", is_bot: true, profile: { display_name: "Assistant" } },
];

type Call = { url: string; params: URLSearchParams; json: unknown };

type SetupOptions = {
  ephemeralFails?: boolean;
  members?: string[];
  unfurl?: "missing_scope" | "rate_limited" | "image_unreachable";
  upload?: "missing_scope";
  pictureRefusals?: number;
  defaultLocale?: MailLocale;
};

function fakeSlack(options: SetupOptions = {}) {
  const calls: Call[] = [];
  let pictureRefusals = options.pictureRefusals ?? 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    const json = url.startsWith("https://hooks.slack.com") ? (JSON.parse(body) as unknown) : null;
    const params = new URLSearchParams(json === null ? body : "");
    calls.push({ url, params, json });
    const method = new URL(url).pathname.replace("/api/", "");
    if (method === "users.info") {
      const user = users.find((item) => item.id === params.get("user"));
      return Response.json(user ? { ok: true, user } : { ok: false, error: "user_not_found" });
    }
    if (method === "users.list") return Response.json({ ok: true, members: users, response_metadata: {} });
    if (method === "conversations.members") {
      return Response.json({
        ok: true,
        members: options.members ?? ["U0ADA", "U0GRACE", "U0LIN", "U0GUEST", "U0BOT"],
        response_metadata: { next_cursor: "" },
      });
    }
    if (method === "chat.postEphemeral" && options.ephemeralFails) {
      return Response.json({ ok: false, error: "not_in_channel" });
    }
    if (method === "chat.unfurl" && options.unfurl === "missing_scope") {
      return Response.json({ ok: false, error: "missing_scope" });
    }
    if (
      method === "chat.unfurl" &&
      options.unfurl === "image_unreachable" &&
      (params.get("unfurls") ?? "").includes('"type":"image"')
    ) {
      return Response.json({ ok: false, error: "cannot_parse_attachment" });
    }
    if (method === "chat.unfurl" && pictureRefusals > 0 && (params.get("unfurls") ?? "").includes('"slack_file"')) {
      pictureRefusals -= 1;
      return Response.json({ ok: false, error: "cannot_parse_attachment" });
    }
    if (method === "chat.unfurl" && options.unfurl === "rate_limited") {
      return new Response("", { status: 429, headers: { "retry-after": "5" } });
    }
    if (method === "files.getUploadURLExternal") {
      return Response.json(
        options.upload === "missing_scope"
          ? { ok: false, error: "missing_scope" }
          : { ok: true, upload_url: "https://files.slack.com/upload/v1/preview01", file_id: "F0PREVIEW" },
      );
    }
    if (method === "conversations.open") return Response.json({ ok: true, channel: { id: "D0ADA" } });
    if (method === "chat.postMessage") return Response.json({ ok: true, ts: "1700000999.000100" });
    return Response.json({ ok: true });
  };
  const of = (method: string) => calls.filter((call) => call.url.endsWith(`/api/${method}`));
  const responses = () => calls.filter((call) => call.url === responseUrl).map((call) => call.json);
  return { calls, fetch: fetchFn, of, responses };
}

class FakeDrive implements SlackDriveAccess {
  accessCalls: DriveSlackAccessRequest[] = [];
  grantCalls: DriveSlackGrantRequest[] = [];
  answer: DriveSlackAccessAnswer = {
    found: true,
    title: "Launch <plan>",
    kind: "artifact",
    mayShare: true,
    missing: [{ email: "lin@northwind.example.com", name: "Lin Tao" }],
  };
  grantAnswer: DriveSlackGrantAnswer = { ok: true, title: "Launch <plan>", granted: 1 };

  async access(input: DriveSlackAccessRequest): Promise<DriveSlackAccessAnswer> {
    this.accessCalls.push(input);
    return this.answer;
  }

  async grant(input: DriveSlackGrantRequest): Promise<DriveSlackGrantAnswer> {
    this.grantCalls.push(input);
    return this.grantAnswer;
  }

  previewCalls: string[] = [];

  async previewImage(token: string): Promise<Uint8Array | null> {
    this.previewCalls.push(token);
    return new TextEncoder().encode("png bytes");
  }
}

async function setup(options: SetupOptions = {}) {
  const database = await openMigratedDatabase("org", migrateOrg);
  databases.push(database);
  const slack = fakeSlack(options);
  const drive = new FakeDrive();
  const logs: string[] = [];
  const waits: number[] = [];
  const links = new SlackLinkAccess({
    sql: database,
    app: async () => app,
    drive,
    publicUrl,
    allowedDomains: ["northwind.example.com"],
    defaultLocale: options.defaultLocale ?? "en",
    fetch: slack.fetch,
    log: (line) => logs.push(line),
    wait: async (ms) => {
      waits.push(ms);
    },
  });
  return { slack, drive, links, logs, waits, database };
}

const membersWithoutGuests = ["U0ADA", "U0GRACE", "U0LIN", "U0BOT"];

const everyoneCanOpenAnswer: DriveSlackAccessAnswer = {
  found: true,
  title: "Launch <plan>",
  kind: "page",
  mayShare: true,
  missing: [],
  everyoneCanOpen: true,
  status: "in-review",
  path: ["Northwind", "Launch"],
  summary: "What ships & when.",
  image: "https://assistant.northwind.example.com/gateway/drive/slack-preview.png?t=abc.def",
};

type Unfurled = {
  blocks: {
    type: string;
    text?: { text: string };
    elements?: { text: string }[];
    image_url?: string;
    slack_file?: { id: string };
    alt_text?: string;
  }[];
};

function unfurled(slack: ReturnType<typeof fakeSlack>): Record<string, string[]> {
  const [call] = slack.of("chat.unfurl");
  const byUrl = JSON.parse(call?.params.get("unfurls") ?? "{}") as Record<string, Unfurled>;
  return Object.fromEntries(
    Object.entries(byUrl).map(([url, preview]) => [
      url,
      preview.blocks.map((block) =>
        block.type === "image"
          ? `image ${block.slack_file?.id ?? block.image_url ?? ""} (${block.alt_text ?? ""})`
          : (block.text?.text ?? block.elements?.[0]?.text ?? ""),
      ),
    ]),
  );
}

function linkShared(urls: string[], extra: Record<string, unknown> = {}) {
  return {
    team_id: "T0NORTH",
    event: {
      type: "link_shared",
      channel: "C0SALES",
      user: "U0ADA",
      message_ts: "1700000000.000100",
      source: "conversations_history",
      links: urls.map((url) => ({ url, domain: "assistant.northwind.example.com" })),
      ...extra,
    },
  };
}

function click(actionId: string, value: string) {
  return {
    type: "block_actions",
    team: { id: "T0NORTH" },
    user: { id: "U0ADA" },
    response_url: responseUrl,
    actions: [{ action_id: actionId, value }],
  };
}

describe("linkTargets", () => {
  it("keeps Drive items and chats of this address only", () => {
    expect(
      linkTargets(
        [
          `${publicUrl}/drive/i/item_plan_01?tab=document`,
          `${publicUrl}/drive/f/folder_02`,
          `${publicUrl}/drive/i/item_plan_01`,
          `${publicUrl}/c/chat_9`,
          "https://elsewhere.example.com/drive/i/item_x",
          `${publicUrl}/drive/trash`,
        ],
        publicUrl,
      ),
    ).toEqual({ items: ["item_plan_01", "folder_02"], chats: true });
  });
});

describe("SlackLinkAccess", () => {
  it("offers the sharer to give view access to the company members of the channel who lack it", async () => {
    const { slack, drive, links } = await setup();
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`]));
    expect(drive.accessCalls).toEqual([
      {
        itemId: "item_plan_01",
        sharerEmail: "ada@northwind.example.com",
        memberEmails: ["grace@northwind.example.com", "lin@northwind.example.com"],
      },
    ]);
    const [ephemeral] = slack.of("chat.postEphemeral");
    expect(ephemeral?.params.get("user")).toBe("U0ADA");
    expect(ephemeral?.params.get("channel")).toBe("C0SALES");
    expect(ephemeral?.params.get("text")).toBe("Lin Tao cannot open *Launch &lt;plan&gt;* yet.");
    const blocks = JSON.parse(ephemeral?.params.get("blocks") ?? "[]") as {
      elements?: { action_id: string; value: string }[];
    }[];
    expect(blocks[1]?.elements?.map((element) => element.action_id)).toEqual([
      grantActionIds.viewer,
      grantActionIds.commenter,
      grantActionIds.editor,
      dismissActionId,
    ]);
    expect(JSON.parse(blocks[1]?.elements?.[0]?.value ?? "{}")).toEqual({
      i: "item_plan_01",
      c: "C0SALES",
      m: "1700000000.000100",
      u: `${publicUrl}/drive/i/item_plan_01`,
    });
  });

  it("says nothing when everyone can open it, and checks a message once", async () => {
    const { slack, drive, links } = await setup();
    drive.answer = { found: true, title: "Plan", kind: "artifact", mayShare: true, missing: [] };
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`]));
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`]));
    expect(drive.accessCalls).toHaveLength(1);
    expect(slack.of("chat.postEphemeral")).toHaveLength(0);
    expect(slack.of("chat.unfurl")).toHaveLength(1);
  });

  it("tells someone who cannot share who is missing, without a button", async () => {
    const { slack, drive, links } = await setup();
    drive.answer = {
      found: true,
      title: "Plan",
      kind: "artifact",
      mayShare: false,
      missing: [
        { email: "lin@northwind.example.com", name: "Lin" },
        { email: "grace@northwind.example.com", name: null },
      ],
    };
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`]));
    const [ephemeral] = slack.of("chat.postEphemeral");
    expect(ephemeral?.params.get("text")).toContain("2 people in this channel cannot open *Plan*");
    expect(ephemeral?.params.get("text")).toContain("Lin, grace@northwind.example.com");
    expect(ephemeral?.params.get("blocks")).toBeNull();
  });

  it("explains that a chat link opens only for its owner", async () => {
    const { slack, drive, links } = await setup();
    await links.shared(linkShared([`${publicUrl}/c/chat_9`]));
    expect(drive.accessCalls).toHaveLength(0);
    expect(slack.of("chat.unfurl")).toHaveLength(0);
    expect(slack.of("chat.postEphemeral")[0]?.params.get("text")).toContain("a chat that only you can see");
  });

  it("explains a chat link even when the message also has a Drive link", async () => {
    const { slack, links } = await setup();
    await links.shared(linkShared([`${publicUrl}/c/chat_9`, `${publicUrl}/drive/i/item_plan_01`]));
    const texts = slack.of("chat.postEphemeral").map((call) => call.params.get("text"));
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("a chat that only you can see");
  });

  it("makes no offer when some channel members cannot be looked up, and shows the restricted preview", async () => {
    const { slack, drive, links, logs } = await setup({ members: ["U0ADA", "U0GHOST"] });
    drive.answer = everyoneCanOpenAnswer;
    const url = `${publicUrl}/drive/i/item_plan_01`;
    await links.shared(linkShared([url]));
    expect(drive.accessCalls).toEqual([
      { itemId: "item_plan_01", sharerEmail: "ada@northwind.example.com", memberEmails: [] },
    ]);
    expect(slack.of("chat.postEphemeral")).toHaveLength(0);
    expect(unfurled(slack)).toEqual({ [url]: [`*<${url}|Launch &lt;plan&gt;>*`, "Status: In review"] });
    expect(logs).toEqual([
      "polen-org: a Slack link preview stayed short (the channel's member list could not be read)",
    ]);
  });

  it("ignores links typed in the composer and people outside the company", async () => {
    const { slack, links } = await setup();
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`], { channel: "COMPOSER", source: "composer" }));
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`], { user: "U0GUEST" }));
    expect(slack.of("chat.postEphemeral")).toHaveLength(0);
    expect(slack.of("chat.unfurl")).toHaveLength(0);
  });

  it("sends the offer by direct message when it cannot post in the channel", async () => {
    const { slack, links } = await setup({ ephemeralFails: true });
    await links.shared(linkShared([`${publicUrl}/drive/i/item_plan_01`]));
    const [direct] = slack.of("chat.postMessage");
    expect(direct?.params.get("channel")).toBe("D0ADA");
    expect(direct?.params.get("text")).toContain("About the link you posted in <#C0SALES>:");
  });

  it("grants access as the person who clicked and replaces the offer", async () => {
    const { slack, drive, links } = await setup();
    await links.action(click(grantActionIds.viewer, JSON.stringify({ i: "item_plan_01", c: "C0SALES" })));
    expect(drive.grantCalls).toEqual([
      {
        itemId: "item_plan_01",
        sharerEmail: "ada@northwind.example.com",
        memberEmails: ["grace@northwind.example.com", "lin@northwind.example.com"],
        role: "viewer",
      },
    ]);
    expect(slack.responses()).toEqual([
      { replace_original: true, text: "Done. Everyone in the channel can now view *Launch &lt;plan&gt;*." },
    ]);
  });

  it("grants the role of the button the person clicked", async () => {
    const { slack, drive, links } = await setup();
    await links.action(click(grantActionIds.editor, JSON.stringify({ i: "item_plan_01", c: "C0SALES" })));
    expect(drive.grantCalls.map((call) => call.role)).toEqual(["editor"]);
    expect(slack.responses()).toEqual([
      { replace_original: true, text: "Done. Everyone who could not open *Launch &lt;plan&gt;* can now edit it." },
    ]);
  });

  it("redoes the preview of the shared message once everyone can open the item", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = everyoneCanOpenAnswer;
    const url = `${publicUrl}/drive/i/item_plan_01`;
    const offer = { i: "item_plan_01", c: "C0SALES", m: "1700000000.000100", u: url };
    await links.action(click(grantActionIds.viewer, JSON.stringify(offer)));
    const [call] = slack.of("chat.unfurl");
    expect(call?.params.get("ts")).toBe("1700000000.000100");
    expect(unfurled(slack)).toEqual({
      [url]: [
        "Northwind · Launch",
        `*<${url}|Launch &lt;plan&gt;>*\nWhat ships &amp; when.`,
        "image F0PREVIEW (Launch <plan>)",
        "Status: In review",
      ],
    });
  });

  it("leaves the preview alone when the offer carries no message or a link to another item", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = everyoneCanOpenAnswer;
    await links.action(click(grantActionIds.viewer, JSON.stringify({ i: "item_plan_01", c: "C0SALES" })));
    const other = { i: "item_plan_01", c: "C0SALES", m: "1700000000.000100", u: `${publicUrl}/drive/i/item_other_01` };
    await links.action(click(grantActionIds.viewer, JSON.stringify(other)));
    expect(slack.of("chat.unfurl")).toHaveLength(0);
  });

  it("says the grant failed when the Drive refuses it", async () => {
    const { slack, drive, links } = await setup();
    drive.grantAnswer = { ok: false, error: "forbidden" };
    await links.action(click(grantActionIds.viewer, JSON.stringify({ i: "item_plan_01", c: "C0SALES" })));
    expect(slack.responses()).toEqual([
      {
        replace_original: true,
        text: `I could not give access. Share it in Pólen: <${publicUrl}/drive/i/item_plan_01|${publicUrl}/drive/i/item_plan_01>`,
      },
    ]);
  });

  it("removes the offer on Not now and ignores other buttons or bad values", async () => {
    const { slack, drive, links } = await setup();
    await links.action(click(dismissActionId, "{}"));
    await links.action(click("other.action", "{}"));
    await links.action(click(grantActionIds.viewer, JSON.stringify({ i: "../x", c: "C0SALES" })));
    expect(slack.responses()).toEqual([{ delete_original: true }]);
    expect(drive.grantCalls).toHaveLength(0);
  });
});

describe("SlackLinkAccess previews", () => {
  const url = `${publicUrl}/drive/i/item_plan_01`;

  it("shows the folder, the title, a sentence and the status when everyone in the channel can open the item", async () => {
    const { slack, drive, links, logs } = await setup({ members: membersWithoutGuests });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(logs).toEqual([]);
    const [call] = slack.of("chat.unfurl");
    expect(call?.params.get("channel")).toBe("C0SALES");
    expect(call?.params.get("ts")).toBe("1700000000.000100");
    expect(unfurled(slack)).toEqual({
      [url]: [
        "Northwind · Launch",
        `*<${url}|Launch &lt;plan&gt;>*\nWhat ships &amp; when.`,
        "image F0PREVIEW (Launch <plan>)",
        "Status: In review",
      ],
    });
    expect(slack.of("chat.postEphemeral")).toHaveLength(0);
  });

  it("shows only the title and the status when someone cannot open the item, and still offers access", async () => {
    const { slack, drive, links, logs } = await setup({ members: membersWithoutGuests });
    drive.answer = {
      ...everyoneCanOpenAnswer,
      everyoneCanOpen: false,
      missing: [{ email: "lin@northwind.example.com", name: "Lin Tao" }],
    };
    await links.shared(linkShared([url]));
    expect(unfurled(slack)).toEqual({ [url]: [`*<${url}|Launch &lt;plan&gt;>*`, "Status: In review"] });
    expect(logs).toEqual(["polen-org: a Slack link preview stayed short (members who cannot open the item: 1)"]);
    expect(slack.of("chat.postEphemeral")).toHaveLength(1);
  });

  it("shows only the title and the status when a guest or someone outside the company is in the channel", async () => {
    const { slack, drive, links, logs } = await setup();
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(unfurled(slack)).toEqual({ [url]: [`*<${url}|Launch &lt;plan&gt;>*`, "Status: In review"] });
    expect(logs).toEqual([
      expect.stringMatching(
        /^polen-org: a Slack link preview stayed short \(guests or people outside the company in the channel: \d+\)$/,
      ),
    ]);
  });

  it("shows only the title when the Drive does not say who can open the item or what its status is", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = { found: true, title: "Plan", kind: "artifact", mayShare: true, missing: [] };
    await links.shared(linkShared([url]));
    expect(unfurled(slack)).toEqual({ [url]: [`*<${url}|Plan>*`] });
  });

  it("leaves out the folder and the status line when the item has none", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = {
      ...everyoneCanOpenAnswer,
      status: undefined,
      path: undefined,
      summary: undefined,
      image: undefined,
    };
    await links.shared(linkShared([url]));
    expect(unfurled(slack)).toEqual({ [url]: [`*<${url}|Launch &lt;plan&gt;>*`] });
  });

  it("leaves out an image whose address is not https", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = { ...everyoneCanOpenAnswer, image: "http://assistant.northwind.example.com/x.png" };
    await links.shared(linkShared([url]));
    expect(unfurled(slack)[url]?.some((text) => text.startsWith("image"))).toBe(false);
  });

  it("previews every address of the item that the message carries, folders included", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = everyoneCanOpenAnswer;
    const withTab = `${url}?tab=document`;
    const folder = `${publicUrl}/drive/f/folder_02`;
    await links.shared(linkShared([withTab, url, folder]));
    expect(drive.accessCalls.map((call) => call.itemId)).toEqual(["item_plan_01", "folder_02"]);
    expect(Object.keys(unfurled(slack))).toEqual([withTab, url, folder]);
  });

  it("writes the preview in the company language, not the language of the person who posted", async () => {
    const { slack, drive, links, database } = await setup({ members: membersWithoutGuests, defaultLocale: "pt-BR" });
    await database.query("INSERT INTO org_people (id, email) VALUES ('person_ada', 'ada@northwind.example.com')");
    await database.query("INSERT INTO org_notification_settings (person_id, locale) VALUES ('person_ada', 'en')");
    drive.answer = {
      ...everyoneCanOpenAnswer,
      everyoneCanOpen: false,
      missing: [{ email: "lin@northwind.example.com", name: "Lin Tao" }],
    };
    await links.shared(linkShared([url]));
    expect(unfurled(slack)[url]?.at(-1)).toBe("Status: Em revisão");
    expect(slack.of("chat.postEphemeral")[0]?.params.get("text")).toContain("cannot open");
  });

  it("shows nothing for links that are not Drive items, or items the person cannot open", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    await links.shared(linkShared([`https://elsewhere.example.com/drive/i/item_x`, `${publicUrl}/drive/trash`]));
    drive.answer = { found: false };
    await links.shared(linkShared([url], { message_ts: "1700000001.000100" }));
    expect(slack.of("chat.unfurl")).toHaveLength(0);
  });

  it("still makes the offer when the preview is refused, and logs one line", async () => {
    const { slack, links, logs } = await setup({ unfurl: "missing_scope" });
    await links.shared(linkShared([url]));
    expect(logs).toEqual(["polen-org: a Slack link preview could not be shown (missing_scope)"]);
    expect(slack.of("chat.postEphemeral")).toHaveLength(1);
  });

  it("uploads the picture to Slack once and reuses the file for the same version", async () => {
    const { slack, drive, links } = await setup({ members: membersWithoutGuests });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    await links.shared(linkShared([url], { message_ts: "1700000000.000200" }));
    expect(drive.previewCalls).toEqual(["abc.def"]);
    expect(slack.of("files.getUploadURLExternal")).toHaveLength(1);
    const uploaded = slack.calls.find((call) => call.url === "https://files.slack.com/upload/v1/preview01");
    expect(uploaded).toBeDefined();
    const completed = slack.of("files.completeUploadExternal")[0]?.params.get("files");
    expect(JSON.parse(completed ?? "[]")).toEqual([{ id: "F0PREVIEW", title: "Launch <plan>" }]);
    for (const call of slack.of("chat.unfurl"))
      expect(call.params.get("unfurls")).toContain('"slack_file":{"id":"F0PREVIEW"}');
  });

  it("points the picture to its address when the app cannot upload files", async () => {
    const { slack, drive, links, logs } = await setup({ members: membersWithoutGuests, upload: "missing_scope" });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(unfurled(slack)[url]).toContain(`image ${everyoneCanOpenAnswer.image ?? ""} (Launch <plan>)`);
    expect(logs).toEqual(["polen-org: a Slack preview picture could not be uploaded (missing_scope)"]);
  });

  it("does not fetch a picture for a short preview", async () => {
    const { drive, links } = await setup();
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(drive.previewCalls).toEqual([]);
  });

  it("waits for a picture Slack is still processing before showing it", async () => {
    const { slack, drive, links, logs, waits } = await setup({ members: membersWithoutGuests, pictureRefusals: 1 });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(waits).toEqual([3_000]);
    expect(slack.of("chat.unfurl")).toHaveLength(2);
    expect(slack.of("chat.unfurl").at(-1)?.params.get("unfurls")).toContain('"slack_file":{"id":"F0PREVIEW"}');
    expect(logs).toEqual([]);
  });

  it("does not wait again for a picture uploaded earlier", async () => {
    const { slack, drive, links, waits } = await setup({ members: membersWithoutGuests, unfurl: "image_unreachable" });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    waits.length = 0;
    const unfurlsBefore = slack.of("chat.unfurl").length;
    await links.shared(linkShared([url], { message_ts: "1700000000.000200" }));
    expect(waits).toEqual([]);
    expect(slack.of("chat.unfurl").length - unfurlsBefore).toBe(2);
  });

  it("shows the preview without its picture when Slack cannot fetch the picture", async () => {
    const { slack, drive, links, logs, waits } = await setup({
      members: membersWithoutGuests,
      unfurl: "image_unreachable",
    });
    drive.answer = everyoneCanOpenAnswer;
    await links.shared(linkShared([url]));
    expect(waits).toEqual([3_000, 6_000]);
    expect(slack.of("chat.unfurl")).toHaveLength(4);
    const last = slack.of("chat.unfurl").at(-1)?.params.get("unfurls") ?? "";
    expect(last).not.toContain('"type":"image"');
    expect(last).toContain("What ships");
    expect(logs).toEqual([
      "polen-org: a Slack link preview could not be shown with its picture (cannot_parse_attachment)",
    ]);
  });

  it("still makes the offer when Slack limits the preview", async () => {
    const { slack, links, logs } = await setup({ unfurl: "rate_limited" });
    await links.shared(linkShared([url]));
    expect(logs).toEqual(["polen-org: a Slack link preview could not be shown (rate_limited)"]);
    expect(slack.of("chat.postEphemeral")).toHaveLength(1);
  });
});
