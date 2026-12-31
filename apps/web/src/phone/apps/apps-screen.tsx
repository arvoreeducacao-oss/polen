import { MagnifyingGlassIcon, PlusIcon, SquaresFourIcon } from "@phosphor-icons/react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { appsFilters, filterLabel, shownLibrary, shownRecent, type AppsFilter } from "../../screens/apps/apps-view.ts";
import { useLibraryApps } from "../../screens/apps/library-apps.ts";
import { useDriveLinks, useDriveStatus } from "../../screens/drive/api.ts";
import { noShortcuts, useDriveShortcuts } from "../../screens/drive/shortcuts.ts";
import { useLibraryItems } from "../../screens/files/library-data.tsx";
import { driveIsShown } from "../../screens/files/places.ts";
import { queryWords } from "../../screens/search/merge.ts";
import { useBackCloses } from "../back-guard.tsx";
import { newChatPath } from "../destinations.ts";
import { useDriveActions, type DriveActions } from "../drive/drive-actions.tsx";
import { DriveOffline, DriveSection, DriveSkeleton } from "../drive/drive-parts.tsx";
import { FileRows } from "../drive/file-list.tsx";
import type { PhoneFile } from "../drive/files.ts";
import { FileTile } from "../drive/tiles.tsx";
import { FindLine } from "../find-line.tsx";
import { PhoneRoom } from "../room.tsx";
import { useRowTouch } from "../row-touch.ts";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { appFiles, foundApps, type AppFiles } from "./app-files.ts";
import "./apps.css";

const filterParam = "show";

type Apps = {
  loading: boolean;
  error: unknown;
  retry: () => Promise<{ isError: boolean }>;
  view: (filter: AppsFilter, query: string) => AppFiles;
};

function useApps(): Apps {
  const status = useDriveStatus();
  const shown = driveIsShown(status.data?.state);
  const shortcuts = useDriveShortcuts();
  const library = useLibraryItems("");
  const links = useDriveLinks();
  const { apps } = useLibraryApps();
  const data = shown ? (shortcuts.data ?? noShortcuts) : noShortcuts;
  const local = { items: library.items, links: links.data ?? [] };
  return {
    loading: status.isLoading || (shown && shortcuts.isLoading) || library.loading,
    error: (shown ? shortcuts.error : null) ?? (library.items.length === 0 ? library.error : null),
    retry: async () => {
      const again = await Promise.all([
        ...(library.error ? [library.retry()] : []),
        ...(shown && shortcuts.error ? [shortcuts.refetch()] : []),
      ]);
      return { isError: again.some((result) => result.isError) };
    },
    view: (filter, query) => appFiles(data, apps, local, { filter, query }),
  };
}

function PinnedApp({ app, actions }: { app: PhoneFile; actions: DriveActions }) {
  const touch = useRowTouch({ onHold: () => actions.start({ kind: "file", file: app }) });
  return (
    <li {...touch}>
      <Link className="ph-app-tile" to={app.href} draggable={false} onClick={() => feel("tap")}>
        <FileTile file={app} />
        <span className="ph-app-name">{app.title}</span>
      </Link>
    </li>
  );
}

function FilterChips({ value, onPick }: { value: AppsFilter; onPick: (filter: AppsFilter) => void }) {
  const { t } = useI18n();
  return (
    <div className="ph-chips" role="radiogroup" aria-label={t("apps.page.filters")}>
      {appsFilters.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          className="ph-chip"
          onClick={() => {
            feel("pick");
            onPick(option);
          }}
        >
          {t(filterLabel[option])}
        </button>
      ))}
    </div>
  );
}

function AppLists({ apps, actions }: { apps: AppFiles; actions: DriveActions }) {
  const { t, plural } = useI18n();
  const [whole, setWhole] = useState(false);
  const { pins, recent, frequent, library } = apps;
  if (pins.length + recent.length + frequent.length + library.length === 0)
    return <PhoneBlank title={t("apps.page.noneHere")} />;
  const shown = whole ? library : library.slice(0, shownLibrary);
  return (
    <>
      {pins.length > 0 ? (
        <DriveSection id="apps-pinned" title={t("apps.page.pinned")}>
          <ul className="ph-app-tiles">
            {pins.map((app) => (
              <PinnedApp key={app.key} app={app} actions={actions} />
            ))}
          </ul>
        </DriveSection>
      ) : null}
      {recent.length > 0 ? (
        <DriveSection id="apps-recent" title={t("apps.page.recent")}>
          <ul className="ph-chats">
            <FileRows files={recent.slice(0, shownRecent)} about="place" actions={actions} />
          </ul>
        </DriveSection>
      ) : null}
      {frequent.length > 0 ? (
        <DriveSection id="apps-frequent" title={t("apps.page.frequent")}>
          <ul className="ph-chats">
            <FileRows
              files={frequent}
              about="place"
              lineOf={({ opens }) => t("phoneScreens.apps.opened", { times: plural("apps.page.opens", opens ?? 0) })}
              actions={actions}
            />
          </ul>
        </DriveSection>
      ) : null}
      {library.length > 0 ? (
        <DriveSection id="apps-yours" title={t("apps.page.yours")}>
          <ul className="ph-chats">
            <FileRows files={shown} about="place" actions={actions} />
          </ul>
          {shown.length < library.length ? (
            <button
              type="button"
              className="ph-bt ph-app-rest"
              onClick={() => {
                feel("tap");
                setWhole(true);
              }}
            >
              {plural("phoneScreens.apps.showAll", library.length)}
            </button>
          ) : null}
        </DriveSection>
      ) : null}
    </>
  );
}

function FindApps({ apps, onClose }: { apps: Apps; onClose: () => void }) {
  const { t } = useI18n();
  const actions = useDriveActions();
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const words = useMemo(() => queryWords(typed), [typed]);
  useBackCloses(true, onClose);
  const found = foundApps(apps.view("all", typed));
  return (
    <PhoneRoom top={<FindLine label={t("apps.page.search")} query={query} onQuery={setQuery} onClose={onClose} />}>
      <h1 className="sr-only">{t("apps.page.title")}</h1>
      {found.length > 0 ? (
        <ul className="ph-chats">
          <FileRows files={found} about="place" words={words} actions={actions} />
        </ul>
      ) : (
        <PhoneBlank title={t("apps.page.noMatch")} />
      )}
      {actions.sheets}
    </PhoneRoom>
  );
}

export function PhoneAppsScreen() {
  const { t } = useI18n();
  const offline = useOffline();
  const apps = useApps();
  const actions = useDriveActions();
  const [params, setParams] = useSearchParams();
  const [finding, setFinding] = useState(false);
  const stopFinding = useCallback(() => setFinding(false), []);
  const filter = appsFilters.find((option) => option === params.get(filterParam)) ?? "all";
  const ready = !offline && !apps.loading && !apps.error;
  const view = apps.view(filter, "");
  useKeptScroll("apps", ready && !finding);
  if (finding && ready) return <FindApps key="find" apps={apps} onClose={stopFinding} />;
  const pick = (next: AppsFilter) => setParams(next === "all" ? {} : { [filterParam]: next }, { replace: true });
  return (
    <PhoneRoom
      refreshes
      key="list"
      actions={
        <div className="ph-room-duo ph-glass">
          <button
            type="button"
            aria-label={t("apps.page.search")}
            disabled={!ready || view.none}
            onClick={() => {
              feel("tap");
              setFinding(true);
            }}
          >
            <MagnifyingGlassIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          <Link to={newChatPath} aria-label={t("apps.page.ask")} onClick={() => feel("tap")}>
            <PlusIcon size={22} weight="bold" aria-hidden="true" />
          </Link>
        </div>
      }
    >
      <h1 className="ph-room-name">{t("apps.page.title")}</h1>
      {offline ? (
        <DriveOffline />
      ) : apps.loading ? (
        <DriveSkeleton />
      ) : apps.error ? (
        <PhoneListError
          error={apps.error}
          title={t("phoneScreens.apps.failed")}
          text={t("phoneScreens.projects.failedHelp")}
          onRetry={apps.retry}
        />
      ) : view.none ? (
        <PhoneBlank
          icon={<SquaresFourIcon size={30} weight="bold" />}
          title={t("apps.page.empty")}
          text={t("apps.page.emptyHelp")}
        >
          <Link className="ph-bt go" to={newChatPath} onClick={() => feel("tap")}>
            {t("apps.page.ask")}
          </Link>
        </PhoneBlank>
      ) : (
        <>
          <FilterChips value={filter} onPick={pick} />
          <AppLists apps={view} actions={actions} />
        </>
      )}
      {actions.sheets}
    </PhoneRoom>
  );
}
