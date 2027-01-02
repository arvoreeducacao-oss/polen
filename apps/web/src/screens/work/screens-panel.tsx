import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { FrameCornersIcon } from "../../components/icons.tsx";
import type { Message, ScreensPart } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveItem } from "../drive/api.ts";
import { screensViewerUrl } from "../drive/screens-view.tsx";
import { StatusPill } from "../drive/status.tsx";
import { PanelTile } from "./shared/kind-tile.tsx";
import { ItemFileActions, PanelHead } from "./shared/panel-head.tsx";
import { usePanelPlace } from "./shared/panel-place.ts";

const screensKeys = ["screens", "proposal", "screen"] as const;

export function withoutScreens(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of screensKeys) next.delete(key);
  return next;
}

export function withScreens(params: URLSearchParams, part: ScreensPart): URLSearchParams {
  const next = withoutScreens(params);
  for (const key of ["artifact", "v", "changes", "versions"]) next.delete(key);
  next.set("screens", part.itemId);
  if (part.proposal) next.set("proposal", part.proposal);
  if (part.screen && part.version) next.set("screen", `${part.screen}/v${part.version}`);
  return next;
}

export function latestScreensPart(messages: readonly Message[], itemId: string): ScreensPart | null {
  for (const message of [...messages].reverse()) {
    const found = message.parts.findLast((part) => part.type === "screens" && part.itemId === itemId);
    if (found?.type === "screens") return found;
  }
  return null;
}

export function ScreensCard({ part, live }: { part: ScreensPart; live: boolean }) {
  const { t } = useI18n();
  const location = useLocation();
  const meta = t("work.screens.cardMeta", { file: part.file });
  const params = new URLSearchParams(location.search);
  const open = params.get("screens") === part.itemId;
  const to = `${location.pathname}?${withScreens(params, part).toString()}`;
  const cardClass = ["card", "artifact-card", live ? "live" : "", open ? "open" : ""].filter(Boolean).join(" ");
  return (
    <div className={cardClass}>
      <PanelTile tone="lilac">
        <FrameCornersIcon size={19} weight="fill" />
      </PanelTile>
      <div className="artifact-card-text">
        <div className="artifact-card-title">{part.title}</div>
        <div className="artifact-card-meta">
          {live ? (
            <span className="artifact-card-now">
              <span className="artifact-card-dot" aria-hidden="true" />
              {`${meta} · ${t("work.artifact.changingNow")}`}
            </span>
          ) : (
            <span>{open ? `${meta} · ${t("work.artifact.openBeside")}` : meta}</span>
          )}
        </div>
      </div>
      <ArrowRightIcon className="artifact-card-go" size={15} weight="bold" aria-hidden="true" />
      <Link className="artifact-card-open" to={to} replace aria-label={`${t("work.artifact.open")}: ${part.title}`} />
    </div>
  );
}

export function ScreensPanel({
  itemId,
  proposal,
  screen,
  title,
  file,
  onClose,
}: {
  itemId: string;
  proposal: string | null;
  screen: string | null;
  title: string;
  file: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const place = usePanelPlace();
  const item = useDriveItem(itemId);
  const frame = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() =>
    screensViewerUrl(itemId, proposal ? `?proposal=${proposal}` : "", screen ? `#${screen}` : "", null),
  );

  useEffect(() => {
    const view = frame.current?.contentWindow;
    if (!view || !screen) return;
    try {
      if (view.location.hash !== `#${screen}`) view.location.hash = screen;
    } catch {
      return;
    }
  }, [screen]);

  const actions = <ItemFileActions itemId={itemId} openLabel={t("work.panel.openInScreens")} />;
  return (
    <section className="artifact-panel screens-panel" aria-label={title}>
      <PanelHead
        tile={
          <PanelTile tone="lilac">
            <FrameCornersIcon size={18} weight="fill" />
          </PanelTile>
        }
        title={title}
        closeLabel={t("work.screens.close")}
        onClose={onClose}
        sub={
          <>
            {item.data?.status ? <StatusPill status={item.data.status} label={item.data.statusLabel} /> : null}
            {file ? <span>{t("work.panel.screensFile", { file })}</span> : null}
          </>
        }
        actions={actions}
      />
      <div className="artifact-body">
        <iframe ref={frame} className="artifact-frame" title={t("drive.screens.frame", { title })} src={src} />
      </div>
      {place ? <place.Foot>{actions}</place.Foot> : null}
    </section>
  );
}
