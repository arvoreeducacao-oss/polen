import { CheckIcon, MagnifyingGlassIcon, PlusIcon, PushPinIcon, SquaresFourIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { DriveOpened, DrivePin, DriveShortcutList } from "@polen/shared";
import { HelpTip } from "../../components/help-tip.tsx";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useNewChatPath } from "../../phone/new-chat.ts";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { useDriveLinks, useDriveStatus } from "../drive/api.ts";
import { PinButton, usePinActions, type PinActions } from "../drive/pin-parts.tsx";
import { noShortcuts, shortcutHref, useDriveShortcuts } from "../drive/shortcuts.ts";
import { EntryIcon } from "../files/entry-view.tsx";
import { driveIsShown } from "../files/places.ts";
import { useInstalledApps } from "./api.ts";
import {
  appsFilters,
  appsView,
  filterLabel,
  shownLibrary,
  shownRecent,
  type AppsFilter,
  type LibraryApp,
} from "./apps-view.ts";
import { useLibraryApps } from "./library-apps.ts";
import "./apps-page.css";

function useInstalledItems(): Set<string> {
  const desktop = desktopPlatform() !== null;
  const installed = useInstalledApps(desktop);
  const links = useDriveLinks(desktop);
  const artifactIds = new Set((installed.data?.apps ?? []).map((app) => app.artifactId));
  return new Set(
    (links.data ?? [])
      .filter((link) => link.kind === "artifact" && artifactIds.has(link.localId))
      .map((link) => link.itemId),
  );
}

function MadeChip() {
  const { t } = useI18n();
  return (
    <span className="files-why made">
      <i className="files-why-grain" aria-hidden="true" />
      {t("files.why.made")}
    </span>
  );
}

function InstalledChip() {
  const { t } = useI18n();
  return (
    <span className="apps-installed">
      <CheckIcon size={12} weight="bold" aria-hidden="true" />
      {t("apps.page.installed")}
    </span>
  );
}

function AppTile({ size = 15 }: { size?: number }) {
  return <EntryIcon category="app" size={size} />;
}

function PinnedCard({
  pin,
  installed,
  opened,
  pins,
}: {
  pin: DrivePin;
  installed: boolean;
  opened: DriveOpened | undefined;
  pins: PinActions;
}) {
  const { relativeTime } = useI18n();
  return (
    <article className="apps-card">
      <div className="apps-card-art" aria-hidden="true">
        <AppTile size={26} />
      </div>
      <div className="apps-card-pin">
        <PinButton target={{ itemId: pin.itemId, title: pin.title }} actions={pins} />
      </div>
      <div className="apps-card-body">
        <Link to={shortcutHref(pin)} className="apps-card-title">
          {pin.title}
        </Link>
        <div className="apps-card-meta">
          {installed ? <InstalledChip /> : pin.made ? <MadeChip /> : null}
          {opened ? <span className="faint">{relativeTime(opened.openedAt)}</span> : null}
        </div>
      </div>
    </article>
  );
}

function RecentRow({ entry, pins }: { entry: DriveOpened; pins: PinActions }) {
  const { t, relativeTime } = useI18n();
  const href = shortcutHref(entry);
  return (
    <li className="apps-row">
      <AppTile />
      <Link to={href} className="apps-row-title" title={entry.title}>
        {entry.title}
      </Link>
      {entry.made ? <MadeChip /> : null}
      <span className="sp" />
      <span className="apps-row-when faint">{relativeTime(entry.openedAt)}</span>
      <span className="apps-row-actions">
        <PinButton target={{ itemId: entry.itemId, title: entry.title }} actions={pins} />
        <Link to={href} className="btn sm" tabIndex={-1} aria-hidden="true">
          {t("apps.page.open")}
        </Link>
      </span>
    </li>
  );
}

function FrequentRow({ entry, most }: { entry: DriveOpened; most: number }) {
  const { plural } = useI18n();
  return (
    <li className="apps-row apps-top-row">
      <Link to={shortcutHref(entry)} className="apps-row-title" title={entry.title}>
        {entry.title}
      </Link>
      <span className="sp" />
      <span className="apps-bar" aria-hidden="true">
        <i style={{ width: `${Math.max(6, Math.round((entry.opens / most) * 100))}%` }} />
      </span>
      <span className="apps-count num">{plural("apps.page.opens", entry.opens)}</span>
    </li>
  );
}

function LibraryRow({ app }: { app: LibraryApp }) {
  const { relativeTime } = useI18n();
  return (
    <li className="apps-row">
      <AppTile />
      <Link to={app.href} className="apps-row-title" title={app.title}>
        {app.title}
      </Link>
      {app.made ? <MadeChip /> : null}
      <span className="sp" />
      <span className="apps-row-when faint">{relativeTime(app.updatedAt)}</span>
    </li>
  );
}

function AppsSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  return (
    <label className="field apps-search">
      <MagnifyingGlassIcon size={16} className="muted" aria-hidden="true" />
      <input
        type="search"
        value={value}
        maxLength={200}
        placeholder={t("apps.page.search")}
        aria-label={t("apps.page.search")}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function AppsBody({
  data,
  library,
  filter,
  onFilter,
  query,
  onAsk,
}: {
  data: DriveShortcutList;
  library: LibraryApp[];
  filter: AppsFilter;
  onFilter: (filter: AppsFilter) => void;
  query: string;
  onAsk: () => void;
}) {
  const { t } = useI18n();
  const pins = usePinActions();
  const installed = useInstalledItems();
  const view = appsView(data, library, { filter, query });

  if (view.none) {
    return (
      <EmptyState icon={<SquaresFourIcon size={22} weight="bold" />} title={t("apps.page.empty")}>
        <p className="sub2">{t("apps.page.emptyHelp")}</p>
        <button type="button" className="btn p" onClick={onAsk}>
          <PlusIcon size={15} weight="bold" />
          {t("apps.page.ask")}
        </button>
      </EmptyState>
    );
  }

  const opened = new Map(data.recent.map((entry) => [entry.itemId, entry]));
  const most = Math.max(1, ...view.frequent.map((entry) => entry.opens));
  const nothing = view.pins.length + view.recent.length + view.frequent.length + view.library.length === 0;

  return (
    <>
      <div className="apps-filters" role="group" aria-label={t("apps.page.filters")}>
        {appsFilters.map((option) => (
          <button
            key={option}
            type="button"
            className={`chip${filter === option ? " on" : ""}`}
            aria-pressed={filter === option}
            onClick={() => onFilter(option)}
          >
            {t(filterLabel[option])}
          </button>
        ))}
      </div>
      {nothing ? <p className="sub2 apps-none">{t(query ? "apps.page.noMatch" : "apps.page.noneHere")}</p> : null}
      {nothing ? null : (
        <section className="apps-section" aria-labelledby="apps-pinned">
          <h2 className="apps-h" id="apps-pinned">
            {t("apps.page.pinned")}
            <span className="apps-h-note">{t("apps.page.pinnedHelp")}</span>
          </h2>
          <div className="apps-cards">
            {view.pins.map((pin) => (
              <PinnedCard
                key={pin.itemId}
                pin={pin}
                installed={installed.has(pin.itemId)}
                opened={opened.get(pin.itemId)}
                pins={pins}
              />
            ))}
            <div className="apps-card apps-card-hint">
              <PushPinIcon size={20} aria-hidden="true" />
              <p>{t("apps.page.pinHint")}</p>
            </div>
          </div>
        </section>
      )}
      {view.recent.length > 0 || view.frequent.length > 0 ? (
        <div className="apps-lists">
          {view.recent.length > 0 ? (
            <section className="apps-section" aria-labelledby="apps-recent">
              <h2 className="apps-h" id="apps-recent">
                {t("apps.page.recent")}
              </h2>
              <ul className="apps-list">
                {view.recent.slice(0, shownRecent).map((entry) => (
                  <RecentRow key={entry.itemId} entry={entry} pins={pins} />
                ))}
              </ul>
            </section>
          ) : null}
          {view.frequent.length > 0 ? (
            <section className="apps-section" aria-labelledby="apps-frequent">
              <h2 className="apps-h" id="apps-frequent">
                {t("apps.page.frequent")}
                <span className="apps-h-note">{t("apps.page.frequentHelp")}</span>
              </h2>
              <ul className="apps-list">
                {view.frequent.map((entry) => (
                  <FrequentRow key={entry.itemId} entry={entry} most={most} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
      {view.library.length > 0 ? (
        <section className="apps-section" aria-labelledby="apps-yours">
          <h2 className="apps-h" id="apps-yours">
            {t("apps.page.yours")}
          </h2>
          <ul className="apps-list">
            {view.library.slice(0, shownLibrary).map((app) => (
              <LibraryRow key={app.key} app={app} />
            ))}
          </ul>
        </section>
      ) : null}
      {pins.toast}
    </>
  );
}

export function AppsScreen() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const status = useDriveStatus();
  const shortcuts = useDriveShortcuts();
  const library = useLibraryApps();
  const [filter, setFilter] = useState<AppsFilter>("all");
  const [query, setQuery] = useState("");
  const shown = driveIsShown(status.data?.state);
  const newChat = useNewChatPath();
  const ask = () => void navigate(newChat);

  let body;
  if (status.isLoading || (shown && shortcuts.isLoading) || library.loading) body = <Loading />;
  else if (shown && shortcuts.isError)
    body = <ErrorState error={shortcuts.error} onRetry={() => void shortcuts.refetch()} />;
  else {
    body = (
      <AppsBody
        data={shown ? (shortcuts.data ?? noShortcuts) : noShortcuts}
        library={library.apps}
        filter={filter}
        onFilter={setFilter}
        query={query.trim()}
        onAsk={ask}
      />
    );
  }

  return (
    <main className="main">
      <div className="top b apps-topbar">
        <span className="help-head">
          <h1 className="files-top-h">{t("apps.page.title")}</h1>
          <HelpTip label={t("common.helpAbout", { topic: t("apps.page.title") })}>
            <p>{t("apps.page.help")}</p>
          </HelpTip>
        </span>
        <span className="sp" />
        <AppsSearch value={query} onChange={setQuery} />
        <button type="button" className="btn p" onClick={ask} data-el="ask-app">
          <PlusIcon size={15} weight="bold" />
          {t("apps.page.ask")}
        </button>
      </div>
      <div className="scroll">
        <div className="apps-page drive-page">{body}</div>
      </div>
    </main>
  );
}
