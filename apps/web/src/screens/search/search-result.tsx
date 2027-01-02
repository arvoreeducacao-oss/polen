import { DotsThreeIcon, FolderSimpleUserIcon, PushPinIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";
import type { DriveItem, DriveMe, DriveOpened, DriveSearchResult } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ConversationMenu, ConversationRename } from "../../components/conversation-menu.tsx";
import { ConversationProjectDialog } from "../../components/conversation-project-dialog.tsx";
import { ChatIcon, FolderIcon, ProjectsIcon } from "../../components/icons.tsx";
import { menuPointOf, type MenuPoint } from "../../components/pointer-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { kindLabel, ownerLabel } from "../drive/drive-list.tsx";
import { shortcutHref } from "../drive/shortcuts.ts";
import { EntryIcon } from "../files/entry-view.tsx";
import { driveEntry, type EntryCategory } from "../files/my-files.ts";
import { shortcutCategory, whereOf } from "../files/recent.ts";
import { highlightParts, type LocalResult } from "./merge.ts";

const noWords: readonly string[] = [];

export function Highlighted({ text, words }: { text: string; words: readonly string[] }) {
  return (
    <>
      {highlightParts(text, words).map((part, index) =>
        part.match ? (
          <mark key={index} className="search-hit">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

function ResultLink({
  to,
  icon,
  type,
  title,
  words = noWords,
  line,
  place,
  at,
  pinned = false,
}: {
  to: string;
  icon: ReactNode;
  type: MessageKey;
  title: string;
  words?: readonly string[];
  line?: ReactNode;
  place?: string | undefined;
  at: string;
  pinned?: boolean;
}) {
  const { t, relativeTime } = useI18n();
  return (
    <Link to={to} className="search-row-link">
      <span className="search-row-icon">{icon}</span>
      <span className="search-row-title">
        <span className="search-row-name">
          <Highlighted text={title} words={words} />
        </span>
        {pinned ? (
          <span className="rec-pin" role="img" aria-label={t("chat.pinned")} title={t("chat.pinned")}>
            <PushPinIcon size={13} weight="fill" />
          </span>
        ) : null}
      </span>
      <span className="sr-only">{t(type)}</span>
      {line ? <span className="search-row-line">{line}</span> : null}
      {place ? (
        <span className="search-row-place" title={place}>
          {place}
        </span>
      ) : null}
      <span className="search-row-date num">{relativeTime(at)}</span>
    </Link>
  );
}

function PlainIcon({ children }: { children: ReactNode }) {
  return (
    <span className="search-plain-icon" aria-hidden="true">
      {children}
    </span>
  );
}

function CategoryMark({ category }: { category: EntryCategory }) {
  if (category === "conversation")
    return (
      <PlainIcon>
        <ChatIcon size={18} />
      </PlainIcon>
    );
  if (category === "project")
    return (
      <PlainIcon>
        <ProjectsIcon size={18} />
      </PlainIcon>
    );
  return <EntryIcon category={category} />;
}

function ItemIcon({ item }: { item: DriveItem }) {
  if (item.kind === "folder") {
    return (
      <PlainIcon>
        {item.teamFolder ? <FolderSimpleUserIcon size={18} weight="bold" /> : <FolderIcon size={18} weight="bold" />}
      </PlainIcon>
    );
  }
  return <CategoryMark category={item.kind === "screens" ? "design" : driveEntry(item, null).category} />;
}

export function DriveResultRow({
  result,
  me,
  words,
}: {
  result: DriveSearchResult;
  me: DriveMe;
  words: readonly string[];
}) {
  const { t } = useI18n();
  const { item, snippet, path } = result;
  const folder = path.length > 0 ? path.join(" / ") : t(item.ownerId === me.id ? "files.title" : "drive.search.shared");
  return (
    <div className="search-row" role="listitem">
      <ResultLink
        to={item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`}
        icon={<ItemIcon item={item} />}
        type={kindLabel[item.kind]}
        title={item.title}
        words={words}
        line={snippet ? <Highlighted text={snippet} words={words} /> : null}
        place={`${folder} · ${ownerLabel(item, me, t)}`}
        at={item.updatedAt}
      />
    </div>
  );
}

const openedPlace = {
  mine: "files.place.mine",
  shared: "files.tree.shared",
  company: "files.tree.company",
} as const satisfies Record<string, MessageKey>;

export function OpenedRow({ opened }: { opened: DriveOpened }) {
  const { t } = useI18n();
  const where = whereOf(opened);
  return (
    <div className="search-row" role="listitem">
      <ResultLink
        to={shortcutHref(opened)}
        icon={<CategoryMark category={shortcutCategory(opened)} />}
        type={kindLabel[opened.kind]}
        title={opened.title}
        place={where === "folder" ? (opened.parentTitle ?? undefined) : t(openedPlace[where])}
        at={opened.openedAt}
      />
    </div>
  );
}

export function LocalResultRow({
  result,
  words,
  place,
  line,
}: {
  result: LocalResult;
  words: readonly string[];
  place?: string | undefined;
  line?: ReactNode;
}) {
  const { t } = useI18n();
  const { conversation, snippet } = result;
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const renamed = useRef(false);
  useEffect(() => {
    if (renaming || !renamed.current) return;
    renamed.current = false;
    if (document.activeElement === document.body) row.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [renaming]);
  if (renaming) {
    return (
      <div className="search-row-rename" role="listitem">
        <ConversationRename
          conversation={conversation}
          onDone={() => {
            renamed.current = true;
            setRenaming(false);
          }}
        />
      </div>
    );
  }
  const openMenu = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu(menuPointOf(event));
  };
  return (
    <div
      ref={row}
      role="listitem"
      className={`search-row has-menu${menu ? " menu-open" : ""}`}
      onContextMenu={openMenu}
    >
      <ResultLink
        to={`/c/${conversation.id}`}
        icon={<CategoryMark category="conversation" />}
        type="drive.kind.conversation"
        title={conversation.title || t("chat.untitled")}
        words={words}
        line={snippet ? <Highlighted text={snippet} words={words} /> : line}
        place={place}
        at={conversation.updatedAt}
        pinned={conversation.pinned}
      />
      <button
        type="button"
        className="ib search-row-more"
        aria-label={t("chat.menu.label")}
        title={t("chat.menu.label")}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(event) => {
          event.stopPropagation();
          setMenu(menuPointOf({ clientX: 0, clientY: 0, currentTarget: event.currentTarget }));
        }}
      >
        <DotsThreeIcon size={16} weight="bold" />
      </button>
      {menu ? (
        <ConversationMenu
          conversation={conversation}
          point={menu}
          current={false}
          onRename={() => setRenaming(true)}
          onMove={() => setMoving(true)}
          onGone={() =>
            row.current
              ?.closest(".search-screen")
              ?.querySelector<HTMLInputElement>(".search-field input")
              ?.focus({ preventScroll: true })
          }
          onClose={() => setMenu(null)}
        />
      ) : null}
      {moving ? <ConversationProjectDialog conversation={conversation} onClose={() => setMoving(false)} /> : null}
    </div>
  );
}
