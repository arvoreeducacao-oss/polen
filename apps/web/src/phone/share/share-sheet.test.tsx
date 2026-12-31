import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { DriveAccessList, DriveItem } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { driveKeys } from "../../screens/drive/api.ts";
import { useSharing } from "../../screens/drive/sharing.ts";
import { ShareRows } from "./share-sheet.tsx";

const quote: DriveItem = {
  id: "item_quote",
  kind: "file",
  title: "Quote.pdf",
  parentId: "folder_fair",
  ownerId: "person_iara",
  ownerName: "Iara Teles",
  teamFolder: false,
  currentVersion: 1,
  access: { owner: true, role: null },
  starred: false,
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-02T10:00:00.000Z",
  trashedAt: null,
};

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

function Rows() {
  return <ShareRows item={quote} sharing={useSharing(quote, true)} onLeave={() => undefined} />;
}

function render(changes: Partial<DriveAccessList> = {}): string {
  const client = new QueryClient();
  client.setQueryData(driveKeys.status, {
    state: "ready",
    person: { id: "person_iara", email: "iara@northwind.example", name: "Iara Teles" },
  });
  client.setQueryData(driveKeys.access(quote.id), { ...everyone, ...changes });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider locale="en">
          <Rows />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const menus = (html: string) => html.split('aria-haspopup="menu"').length - 1;

describe("sharing on the phone", () => {
  it("lists the owner, then who has access, then the company", () => {
    const html = render();
    const places = ["Iara Teles", "Dana Reyes", "Events", "Restricted"].map((name) => html.indexOf(name));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(html).toContain("6 people · from the folder Spring fair");
    expect(menus(html)).toBe(3);
  });

  it("puts who is asking above who already has access", () => {
    const html = render({
      requests: [
        {
          person: { id: "person_caio", name: "Caio Lemos", email: "caio@northwind.example", picture: null },
          role: "commenter",
          createdAt: "2026-03-02T10:00:00.000Z",
        },
      ],
    });
    expect(html.indexOf("Caio Lemos")).toBeLessThan(html.indexOf("Iara Teles"));
    expect(html).toContain("Give access");
    expect(html).toContain("Dismiss");
  });

  it("gives the whole company its own role", () => {
    const html = render({ company: { role: "viewer", people: 40, inheritedFrom: null } });
    expect(html).toContain("40 people today");
    expect(html).toContain("Access of everyone at the company");
    expect(menus(html)).toBe(4);
  });

  it("only leads to the folder when the person can't share", () => {
    const html = render({ canShare: false });
    expect(html).toContain("Ask its owner to share it");
    expect(html).not.toContain("Add people or groups");
    expect(menus(html)).toBe(1);
  });

  it("reads as restricted when the Drive says nothing about the company", () => {
    expect(render({ company: undefined })).toContain("Only the people and groups above");
  });
});
