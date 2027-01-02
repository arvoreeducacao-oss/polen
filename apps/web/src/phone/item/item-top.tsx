import { CaretLeftIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { ChatCircleTextIcon } from "../../components/icons.tsx";
import { drivePageContextTab, type DrivePageTab } from "@polen/shared";
import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { RoomPresence } from "../../screens/drive/document-room.tsx";
import type { ItemParts, PageTrailState } from "../../screens/drive/item-screen.tsx";
import { pageTabName, pageTabsOf } from "../../screens/drive/page-view.tsx";
import { LatePill } from "../late-pill.tsx";
import { useLeave } from "../leave.ts";
import { RoomButton } from "../room.tsx";
import { Segments } from "../segments.tsx";
import { feel } from "../touch.ts";
import { useWriting } from "../writing.ts";
import { StatusMark, useItemBy } from "./item-by.tsx";
import { ItemNotices } from "./item-notices.tsx";
import { isSlides, leadsWithTitle } from "./item-shape.ts";
import { WritingTop } from "./writing-top.tsx";

function PageTabs({ tabs }: { tabs: PageTrailState }) {
  const { t } = useI18n();
  const { manifest, selection, onSelect } = tabs;
  const shown = pageTabsOf(manifest);
  const listed: DrivePageTab[] = selection.tab === drivePageContextTab ? [...shown, drivePageContextTab] : shown;
  if (listed.length < 2) return null;
  return (
    <div className="ph-item-tabs">
      <Segments
        label={t("drive.page.tabs")}
        options={listed.map((tab) => ({ value: tab, label: t(pageTabName[tab]) }))}
        value={selection.tab}
        onPick={(tab) => onSelect({ tab, entry: null })}
      />
    </div>
  );
}

export function NamePill({ title, line }: { title: string; line: ReactNode }) {
  return (
    <div className="ph-pill ph-glass">
      <h1 className="ph-cut">{title}</h1>
      {line ? <span className="ph-pill-line ph-cut">{line}</span> : null}
    </div>
  );
}

function ItemPill({ parts, slides }: { parts: ItemParts; slides: number | null }) {
  const { plural } = useI18n();
  const { shell, me } = parts;
  const by = useItemBy(shell, me);
  return (
    <NamePill
      title={shell.title}
      line={
        <>
          {shell.status ? (
            <>
              <StatusMark status={shell.status} />
              {" · "}
            </>
          ) : null}
          {slides === null ? null : `${plural("phoneScreens.slides.count", slides)} · `}
          {by.line}
        </>
      }
    />
  );
}

function CommentsButton({ parts }: { parts: ItemParts }) {
  const { t, number, plural } = useI18n();
  const { comments, onSide } = parts;
  const { open, waiting, onWaiting } = comments;
  const label =
    waiting > 0
      ? t("drive.comments.openCountWaiting", {
          count: number(open),
          waiting: plural("drive.comments.waitingMentions", waiting),
        })
      : open > 0
        ? t("drive.comments.openCount", { count: number(open) })
        : t("drive.comments.open");
  const count = waiting > 0 ? waiting : open;
  return (
    <button
      type="button"
      className="ph-item-talk"
      aria-label={label}
      aria-haspopup="dialog"
      onClick={() => {
        feel("tap");
        if (waiting > 0) onWaiting();
        else onSide("comments");
      }}
    >
      <ChatCircleTextIcon size={22} weight="bold" aria-hidden="true" />
      {count > 0 ? (
        <span className={waiting > 0 ? "ph-count" : "ph-count quiet"} aria-hidden="true">
          {number(count)}
        </span>
      ) : null}
    </button>
  );
}

export function ItemTop({
  parts,
  scrolled,
  slides,
  onMore,
}: {
  parts: ItemParts;
  scrolled: boolean;
  slides: number | null;
  onMore: () => void;
}) {
  const { t } = useI18n();
  const { shell, back, manifest, code, room, tabs, keptAt, copy } = parts;
  const leave = useLeave(back);
  const writing = useWriting();
  const notices = <ItemNotices keptAt={keptAt} room={room} copy={copy} />;
  if (writing) {
    const live = room.state === "ready" ? room : null;
    return (
      <>
        <WritingTop
          writing={writing}
          state={
            live?.binding.canWrite ? t(live.pending ? "work.editable.saving" : "work.editable.saved") : shell.title
          }
          people={live?.people}
          extra={
            isSlides(manifest) && !keptAt ? (
              <div className="ph-room-duo ph-glass">
                <CommentsButton parts={parts} />
              </div>
            ) : null
          }
        />
        {notices}
      </>
    );
  }
  return (
    <>
      <div className="ph-item-top">
        <RoomButton label={t("common.back")} onClick={leave}>
          <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
        </RoomButton>
        <div className="ph-room-title">
          {leadsWithTitle(manifest, code?.on ?? false) ? (
            <LatePill title={shell.title} shown={scrolled} />
          ) : (
            <ItemPill parts={parts} slides={slides} />
          )}
        </div>
        {room.state === "ready" ? <RoomPresence people={room.people} /> : null}
        <div className="ph-room-duo ph-glass">
          {keptAt ? null : <CommentsButton parts={parts} />}
          <button
            type="button"
            aria-label={t("drive.more", { title: shell.title })}
            aria-haspopup="dialog"
            onClick={() => {
              feel("tap");
              onMore();
            }}
          >
            <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
          </button>
        </div>
      </div>
      {tabs ? <PageTabs tabs={tabs} /> : null}
      {notices}
    </>
  );
}
