import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type {
  ArtifactSummary,
  DriveAccessList,
  DriveBlobRef,
  DriveItem,
  DriveManifest,
  DriveMe,
  DriveStatus,
  DriveStatusHistory,
} from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { I18nProvider } from "../../lib/i18n.tsx";
import { FilePage } from "../files/file-page.tsx";
import { artifactKeys } from "../work/artifacts/api.ts";
import { driveKeys } from "./api.ts";
import { Composer } from "./comments.tsx";
import { CopyComparePanel, type PendingCopy } from "./copy-notice.tsx";
import { RoomModelWork, RoomOfflineNotice, RoomPresence } from "./document-room.tsx";
import { DriveItemScreen } from "./item-screen.tsx";
import { DriveShareDialog } from "./share-dialog.tsx";
import { StatusControl, StatusHistory } from "./status.tsx";

const nothing = () => undefined;
const madeAt = "2026-03-01T10:00:00.000Z";
const iara: DriveMe = { id: "person_iara", email: "iara@northwind.example", name: "Iara Teles" };
const ready: DriveStatus = { state: "ready", person: iara };

const blob = (name: string, mediaType: string): DriveBlobRef => ({
  sha256: "b".repeat(64),
  size: 2048,
  mediaType,
  name,
});

const item = (changes: Partial<DriveItem> = {}): DriveItem => ({
  id: "item_quote",
  kind: "file",
  title: "Quote.pdf",
  parentId: "folder_fair",
  ownerId: "person_dana",
  ownerName: "Dana Reyes",
  teamFolder: false,
  currentVersion: 3,
  access: { owner: false, role: "editor" },
  starred: false,
  createdAt: madeAt,
  updatedAt: madeAt,
  trashedAt: null,
  ...changes,
});

const quote: DriveManifest = { kind: "file", blob: blob("Quote.pdf", "application/pdf") };

function render(children: ReactNode, prepare: (client: QueryClient) => void = nothing, address = "/"): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  client.setQueryData(driveKeys.status, ready);
  client.setQueryData(driveKeys.links, []);
  prepare(client);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[address]}>
        <I18nProvider locale="en">{children}</I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function broken(client: QueryClient, queryKey: readonly unknown[], error: ApiError): void {
  const query = client.getQueryCache().build(client, { queryKey });
  query.setState({ status: "error", error, fetchStatus: "idle" });
}

const inOrder = (html: string, words: string[]) => {
  const places = words.map((word) => html.indexOf(word));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
};

describe("sharing on the computer", () => {
  const everyone: DriveAccessList = {
    owner: { id: "person_iara", name: "Iara Teles", email: "iara@northwind.example", picture: null },
    entries: [
      {
        principal: { kind: "person", id: "person_dana" },
        name: "Dana Reyes",
        email: "dana@northwind.example",
        members: null,
        picture: null,
        role: "editor",
        inheritedFrom: null,
      },
      {
        principal: { kind: "group", id: "group_events" },
        name: "Events",
        email: null,
        members: 6,
        picture: null,
        role: "commenter",
        inheritedFrom: { id: "folder_fair", title: "Spring fair" },
      },
    ],
    company: null,
    canShare: true,
  };
  const dialog = (list: DriveAccessList) =>
    render(<DriveShareDialog open item={item()} onClose={nothing} />, (client) =>
      client.setQueryData(driveKeys.access("item_quote"), list),
    );

  it("lists the owner, who has access and the company, then the link", () => {
    const html = dialog(everyone);
    expect(html).toContain('role="dialog"');
    inOrder(html, ["People with access", "Iara Teles", "Dana Reyes", "Events", "General access", "Copy link"]);
    expect(html).toContain("dana@northwind.example");
    expect(html).toContain("6 people");
    expect(html).toContain("from the folder");
    expect(html).toContain('href="/drive/f/folder_fair"');
    expect(html).toContain("Works only for people with access");
  });

  it("shows who is asking above who already has access", () => {
    const request = {
      person: { id: "person_caio", name: "Caio Lemos", email: "caio@northwind.example", picture: null },
      role: "commenter" as const,
      createdAt: madeAt,
    };
    inOrder(dialog({ ...everyone, requests: [request] }), ["Caio Lemos", "People with access"]);
  });

  it("does not offer to add people to who cannot share", () => {
    const html = dialog({ ...everyone, canShare: false });
    expect(html).toContain("Dana Reyes");
    expect(html).not.toContain('role="combobox"');
    expect(dialog(everyone)).toContain('role="combobox"');
  });
});

describe("the status of a file on the computer", () => {
  it("is a menu for who can change it and a label for who cannot", () => {
    const changes = render(<StatusControl item={item({ status: "in-review" })} />);
    expect(changes).toContain("drive-status-trigger");
    expect(changes).toContain("In review");
    const reads = render(
      <StatusControl item={item({ status: "in-review", access: { owner: false, role: "viewer" } })} />,
    );
    expect(reads).toContain("In review");
    expect(reads).not.toContain("drive-status-trigger");
    expect(render(<StatusControl item={item()} />)).toBe("");
  });

  it("tells who moved it and who opened it again", () => {
    const history: DriveStatusHistory = {
      status: "in-review",
      label: "in-review",
      history: [
        { status: "in-review", label: "in-review", previous: "decided", reopened: true, by: { ...iara }, at: madeAt },
        {
          status: "decided",
          label: "decided",
          previous: "draft",
          reopened: false,
          by: { id: "person_dana", name: "Dana Reyes", email: "dana@northwind.example" },
          at: madeAt,
        },
        { status: "draft", label: "draft", previous: null, reopened: false, by: null, at: madeAt },
      ],
    };
    const html = render(<StatusHistory item={item({ status: "in-review" })} me={iara} />, (client) =>
      client.setQueryData(driveKeys.itemStatus("item_quote"), history),
    );
    inOrder(html, ["Status history", "reopened by you", "by Dana Reyes", "by Someone else"]);
  });
});

describe("a document with people in it, on the computer", () => {
  const person = (name: string, personId: string) => ({ name, personId, color: "#000000", hue: "sky" as const });

  it("names who is here", () => {
    expect(render(<RoomPresence people={[]} />)).toBe("");
    const two = render(<RoomPresence people={[person("Dana Reyes", "dana"), person("Caio Lemos", "caio")]} />);
    expect(two).toContain('aria-label="Dana Reyes and Caio Lemos are here"');
  });

  it("says for how long there is no connection", () => {
    const html = render(<RoomOfflineNotice offlineMs={42_000} pending={false} onRetry={nothing} />);
    expect(html).toContain("No connection for 40 seconds.");
    expect(html).toContain("The document is read-only until the network is back.");
    expect(html).toContain("Try now");
  });

  it("says what the assistant is filling", () => {
    const work = { round: "one", label: "Price", done: 3, total: 9 };
    expect(render(<RoomModelWork work={work} canStop={false} onStop={nothing} />)).toContain(
      "is filling Price, 3 of 9",
    );
  });

  it("puts the changes of the copy before the ones of the document", () => {
    const change = (title: string) => ({
      title,
      detail: null,
      copy: { text: "Forty tents" },
      now: { text: "Thirty tents" },
    });
    const pending: PendingCopy = {
      kind: "document",
      date: "March 1",
      summary: "2 changes",
      mine: [change("Tents")],
      later: [change("Chairs")],
      bring: nothing,
      notNow: nothing,
    };
    inOrder(render(<CopyComparePanel pending={pending} onClose={nothing} />), [
      "Only in your copy",
      "Tents",
      "Changed in the document after your copy",
      "Chairs",
    ]);
  });
});

describe("writing a comment on the computer", () => {
  it("starts with the text it got, takes a picture and only sends what has something", () => {
    const composer = (initialText: string) =>
      render(
        <Composer itemId="item_quote" placeholder="Reply" initialText={initialText} attach onSend={async () => true} />,
      );
    const written = composer("Can we close it?");
    expect(written).toContain("Can we close it?</textarea>");
    expect(written).toContain('aria-label="Attach an image"');
    const send = (html: string) => html.slice(html.indexOf("drive-cm-send"), html.indexOf("drive-cm-send") + 80);
    expect(send(written)).not.toContain("disabled");
    expect(send(composer(""))).toContain("disabled");
  });
});

describe("a file of the Drive on the computer", () => {
  const screen = (shown: DriveItem | null, manifest: DriveManifest = quote, gate: DriveStatus = ready) =>
    render(
      <Routes>
        <Route path="drive/i/:itemId" element={<DriveItemScreen />} />
        <Route path="drive/f/:folderId" element={<p>The folder</p>} />
      </Routes>,
      (client) => {
        client.setQueryData(driveKeys.status, gate);
        if (!shown) return broken(client, driveKeys.item("item_quote"), new ApiError(404, "not_found"));
        client.setQueryData(driveKeys.item("item_quote"), shown);
        client.setQueryData(driveKeys.version("item_quote", shown.currentVersion), {
          version: { number: shown.currentVersion },
          manifest,
        });
      },
      "/drive/i/item_quote",
    );

  it("keeps the bar with the name, the role, the download, sharing, comments and versions", () => {
    const html = screen(item());
    inOrder(html.slice(html.indexOf("drive-item-top")), [
      "Quote.pdf</h1>",
      "You can edit",
      'aria-label="Share"',
      'aria-label="Comments"',
      'aria-label="Versions"',
    ]);
    expect(html).toContain('<span class="top-label">Download</span>');
    expect(html).not.toContain("mobile-header");
    expect(html).not.toContain("ph-screen");
  });

  it("leaves out the versions of a file that has only one", () => {
    expect(screen(item({ currentVersion: 1 }))).not.toContain('aria-label="Versions"');
  });

  it("offers to continue a chat and says it is read only", () => {
    const chat: DriveManifest = {
      kind: "conversation",
      messages: [
        {
          id: "one",
          role: "user",
          text: "What is missing for the fair?",
          model: null,
          attachments: [],
          createdAt: madeAt,
        },
      ],
    };
    const html = screen(item({ kind: "conversation", title: "Spring fair" }), chat);
    expect(html).toContain("What is missing for the fair?");
    expect(html).toContain("drive-readonly-wrap");
  });

  it("asks for access when it is closed, and offers to try again when the Drive does not answer", () => {
    const closed = screen(null);
    expect(closed).toContain("Ask for access");
    const away = screen(item(), quote, { state: "unreachable" });
    expect(away).toContain("Try again");
    expect(away).not.toContain("drive-item-top");
  });
});

describe("a file kept outside the Drive, on the computer", () => {
  const artifact: ArtifactSummary = {
    id: "art_fair",
    title: "Spring fair",
    kind: "markdown",
    language: null,
    conversationId: "chat_fair",
    conversationTitle: "Planning the fair",
    projectId: null,
    latestVersion: 2,
    createdAt: madeAt,
    updatedAt: madeAt,
  };
  const page = (address: string, prepare: (client: QueryClient) => void) =>
    render(
      <Routes>
        <Route path="files/:fileId" element={<FilePage />} />
      </Routes>,
      prepare,
      address,
    );
  const kept = (number: number, content: string) => (client: QueryClient) => {
    client.setQueryData(artifactKeys.detail("art_fair"), {
      artifact,
      versions: [2, 1].map((version) => ({ version, size: 10, author: null, createdAt: madeAt })),
    });
    client.setQueryData(artifactKeys.version("art_fair", number), {
      artifactId: "art_fair",
      version: number,
      content,
      fileId: null,
      author: null,
      createdAt: madeAt,
    });
  };

  it("shows the content, the versions with a way back and the details", () => {
    const html = page("/files/art_fair", kept(2, "Tents and chairs"));
    expect(html).toContain("Tents and chairs");
    inOrder(html, ["Versions", "Latest", "Restore", "Details", "Planning the fair"]);
    expect(html.match(/file-version on/g)).toHaveLength(1);
  });

  it("opens the version of the address, and the latest one when that does not exist", () => {
    expect(page("/files/art_fair?v=1", kept(1, "Only tents"))).toContain("Only tents");
    expect(page("/files/art_fair?v=9", kept(2, "Tents and chairs"))).toContain("Tents and chairs");
  });

  it("says when the file is gone", () => {
    const html = page("/files/art_fair", (client) =>
      broken(client, artifactKeys.detail("art_fair"), new ApiError(404, "not_found")),
    );
    expect(html).toContain("This file is not here anymore");
  });
});
