import { ArrowBendUpRightIcon } from "@phosphor-icons/react";
import { ChatCircleTextIcon } from "../../components/icons.tsx";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { canDo } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useRestoreVersion, type ItemParts, type PageTrailState } from "../../screens/drive/item-screen.tsx";
import { isLatestEntry, pageEntry, pageTabName } from "../../screens/drive/page-view.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { useAskAbout } from "./ask-item.ts";
import { AskPill, DockNote, PresentButton } from "./dock-parts.tsx";
import { askLabel, isSlides } from "./item-shape.ts";

function OldVersionDock({ parts }: { parts: ItemParts }) {
  const { t } = useI18n();
  const { item, versions } = parts;
  const { shown, openFrame, onRestoreFrame, onView } = versions;
  const { allowed, busy, failure, restore } = useRestoreVersion(item, shown, () => onView(null));
  const restoreIt = async () => {
    if (await restore()) {
      feel("done");
      showToast({ text: t("phoneScreens.item.restored", { number: shown }) });
    } else feel("wrong");
  };
  const act = openFrame
    ? onRestoreFrame && { label: t("drive.versions.restoreFrame"), run: onRestoreFrame }
    : allowed && { label: t("drive.versions.restore"), run: () => void restoreIt() };
  return (
    <>
      <DockNote>
        {openFrame
          ? t("drive.versions.viewingFrame", { number: openFrame.number, name: openFrame.name, version: shown })
          : t("drive.versions.viewing", { number: shown })}
        {act ? ` ${t(openFrame ? "drive.versions.restoreFrameHelp" : "drive.versions.restoreHelp")}` : null}
      </DockNote>
      {failure ? <DockNote wrong>{t(failure)}</DockNote> : null}
      <div className="ph-item-acts">
        <button
          type="button"
          className="ph-bt ph-glass"
          onClick={() => {
            feel("tap");
            onView(null);
          }}
        >
          {t("drive.versions.backToCurrent")}
        </button>
        {act ? (
          <button
            type="button"
            className="ph-bt go wide"
            disabled={busy}
            onClick={() => {
              feel("tap");
              act.run();
            }}
          >
            {t(openFrame ? "drive.versions.restoreFrame" : "phoneScreens.item.restore")}
          </button>
        ) : null}
      </div>
    </>
  );
}

function OldEntryDock({ tabs }: { tabs: PageTrailState }) {
  const { t } = useI18n();
  const { manifest, selection, onSelect } = tabs;
  const number = pageEntry(manifest, selection)?.number ?? 1;
  return (
    <>
      <DockNote>{t("drive.page.viewing", { number, tab: t(pageTabName[selection.tab]) })}</DockNote>
      <div className="ph-item-acts">
        <button
          type="button"
          className="ph-bt ph-glass wide"
          onClick={() => {
            feel("tap");
            onSelect({ tab: selection.tab, entry: null });
          }}
        >
          {t("drive.page.backToLatest")}
        </button>
      </div>
    </>
  );
}

function ChatDock({ parts }: { parts: ItemParts }) {
  const { t } = useI18n();
  const { localChatId, proceed } = parts;
  return (
    <>
      {proceed.failure ? <DockNote wrong>{t(proceed.failure)}</DockNote> : null}
      <div className="ph-item-acts">
        {localChatId ? (
          <Link className="ph-bt go wide" to={`/c/${localChatId}`} onClick={() => feel("tap")}>
            <ChatCircleTextIcon size={20} weight="bold" aria-hidden="true" />
            {t("drive.item.openChat")}
          </Link>
        ) : (
          <button
            type="button"
            className="ph-bt go wide"
            disabled={proceed.busy}
            onClick={() => {
              feel("tap");
              proceed.start();
            }}
          >
            <ArrowBendUpRightIcon size={20} weight="bold" aria-hidden="true" />
            {t("drive.item.continue")}
          </button>
        )}
      </div>
    </>
  );
}

function AskDock({ parts, asks }: { parts: ItemParts; asks: boolean }) {
  const { t } = useI18n();
  const askAbout = useAskAbout(parts.shell, asks);
  const { item, manifest, editing, isVideo, onPresent, versions } = parts;
  const writes = item.kind === "artifact" && canDo(item.access, "write", item.kind);
  const failure: MessageKey | null = versions.restoreFrameFailed
    ? "drive.versions.restoreFrameFailed"
    : editing.failure;
  const ask = () => (writes ? editing.start() : askAbout());
  return (
    <>
      {failure ? <DockNote wrong>{t(failure)}</DockNote> : null}
      <div className="ph-item-acts">
        {asks ? <AskPill label={t(askLabel(manifest, writes))} busy={editing.busy} onAsk={ask} /> : null}
        {onPresent ? (
          <PresentButton isVideo={isVideo} slides={isSlides(manifest)} alone={!asks} onPresent={() => onPresent()} />
        ) : null}
      </div>
    </>
  );
}

export function itemDock(parts: ItemParts, offline: boolean): ReactNode {
  const { item, keptAt, manifest, versions, tabs, onPresent } = parts;
  if (!manifest) return null;
  if (!versions.live) return <OldVersionDock parts={parts} />;
  if (tabs && !isLatestEntry(tabs.manifest, tabs.selection)) return <OldEntryDock tabs={tabs} />;
  if (keptAt) return null;
  if (item.kind === "conversation") return offline ? null : <ChatDock parts={parts} />;
  if (offline && !onPresent) return null;
  return <AskDock parts={parts} asks={!offline} />;
}
