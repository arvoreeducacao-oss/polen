import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { DriveOpened, DriveShortcutList, DriveStatus } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { driveKeys } from "../../screens/drive/api.ts";
import { noShortcuts, shortcutKeys } from "../../screens/drive/shortcuts.ts";
import { artifactKeys } from "../../screens/work/artifacts/api.ts";
import { appFiles, foundApps } from "./app-files.ts";
import { PhoneAppsScreen } from "./apps-screen.tsx";

const app = (itemId: string, title: string, changes: Partial<DriveOpened> = {}): DriveOpened => ({
  itemId,
  title,
  kind: "artifact",
  artifactKind: "html",
  parentId: null,
  parentTitle: null,
  owner: true,
  company: false,
  made: false,
  openedAt: "2026-03-02T09:00:00.000Z",
  opens: 1,
  ...changes,
});

const rooms = app("item_rooms", "Room map", { owner: false, company: true, opens: 12 });
const raffle = app("item_raffle", "Prize draw", { opens: 3 });
const plan = app("item_plan", "Fair plan.pdf", { kind: "file", artifactKind: null });

const shortcuts: DriveShortcutList = {
  pins: [{ ...rooms, pinnedAt: "2026-03-01T09:00:00.000Z" }],
  recent: [raffle, plan],
  frequent: [rooms, raffle],
};

const status = { state: "ready", person: { id: "person_iara" } } as DriveStatus;

function render(path: string, data: DriveShortcutList = shortcuts, filesFail = false): string {
  const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
  client.setQueryData(driveKeys.status, status);
  client.setQueryData(driveKeys.links, []);
  client.setQueryData(shortcutKeys.all, data);
  client.setQueryData(["files", ""], []);
  client.setQueryData([...artifactKeys.all, "library", ""], { artifacts: [], fileIds: [] });
  if (filesFail)
    client
      .getQueryCache()
      .find({ queryKey: ["files", ""] })
      ?.setState({ status: "error", data: undefined, error: new Error("no answer"), fetchStatus: "idle" });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <PhoneAppsScreen />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the apps on the phone", () => {
  it("puts the pinned apps first as icons and leaves out what is not an app", () => {
    const html = render("/apps");
    expect(html.indexOf("Pinned")).toBeLessThan(html.indexOf("Opened recently"));
    expect(html).toMatch(/class="ph-app-tile"[^>]*href="\/drive\/i\/item_rooms"/);
    expect(html).toContain("Prize draw");
    expect(html).not.toContain("Fair plan.pdf");
  });

  it("says how many times the ones the person opens most were opened", () => {
    const html = render("/apps");
    expect(html).toContain("12 times in 30 days");
    expect(html).toContain("3 times in 30 days");
  });

  it("narrows the lists with the filter of the address", () => {
    const html = render("/apps?show=company");
    expect(html).toContain("Room map");
    expect(html).not.toContain("Prize draw");
  });

  it("offers to ask for an app when there is none", () => {
    const html = render("/apps", noShortcuts);
    expect(html).toContain("No apps yet");
    expect(html).toContain("Ask for an app");
  });

  it("says that the apps did not load instead of saying there is none", () => {
    const html = render("/apps", noShortcuts, true);
    expect(html).toContain("Try again");
    expect(html).not.toContain("No apps yet");
  });
});

describe("the search of the apps", () => {
  it("shows once an app that is in more than one list", () => {
    const view = appFiles(shortcuts, [], { items: [], links: [] }, { filter: "all", query: "" });
    expect(foundApps(view).map(({ title }) => title)).toEqual(["Prize draw", "Room map"]);
  });
});
