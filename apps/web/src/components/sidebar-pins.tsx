import { PushPinSlashIcon } from "@phosphor-icons/react";
import { Link, useLocation } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { usePinActions } from "../screens/drive/pin-parts.tsx";
import { shortcutHref, useDriveShortcuts } from "../screens/drive/shortcuts.ts";
import { EntryIcon } from "../screens/files/entry-view.tsx";
import { shortcutCategory } from "../screens/files/recent.ts";
import { PinnedProjectRows, usePinnedProjects } from "../screens/work/projects/sidebar-parts.tsx";
import "../screens/drive/pin-parts.css";

export function SidebarPins({ collapsed }: { collapsed: boolean }) {
  const { t } = useI18n();
  const location = useLocation();
  const pins = useDriveShortcuts().data?.pins ?? [];
  const pinnedProjects = usePinnedProjects();
  const actions = usePinActions();
  if (collapsed || (pins.length === 0 && pinnedProjects.projects.length === 0)) return actions.toast;
  return (
    <>
      <div className="sh side-fade">{t("nav.pinned")}</div>
      <div className="side-pins side-fade drive-page" data-el="pinned">
        <PinnedProjectRows projects={pinnedProjects.projects} activeId={pinnedProjects.activeId} />
        {pins.map((pin) => {
          const href = shortcutHref(pin);
          const on = location.pathname === href;
          return (
            <div key={pin.itemId} className={`rec-row${on ? " on" : ""}`}>
              <Link
                to={href}
                className="rec rec-link side-pin"
                title={pin.title}
                aria-current={on ? "page" : undefined}
              >
                <EntryIcon category={shortcutCategory(pin)} size={13} />
                <span className="rec-title">{pin.title}</span>
              </Link>
              <button
                type="button"
                className="rec-more"
                aria-label={`${t("drive.pin.unpin")}: ${pin.title}`}
                title={t("drive.pin.unpin")}
                disabled={actions.busy}
                onClick={() => actions.setPinned({ itemId: pin.itemId, title: pin.title }, false)}
              >
                <PushPinSlashIcon size={14} />
              </button>
            </div>
          );
        })}
      </div>
      {actions.toast}
    </>
  );
}
