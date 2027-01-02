import { DotsThreeIcon, HardDrivesIcon, LaptopIcon, PushPinIcon } from "@phosphor-icons/react";
import { ChatIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link } from "react-router";
import type { DriveMe, DriveSearchResult } from "@polen/shared";
import { ConversationMenu, ConversationRename } from "../../components/conversation-menu.tsx";
import { ConversationProjectDialog } from "../../components/conversation-project-dialog.tsx";
import { menuPointOf, type MenuPoint } from "../../components/pointer-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { KindIcon, kindLabel, ownerLabel } from "../drive/drive-list.tsx";
import { highlightParts, type LocalResult } from "./merge.ts";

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

export function DriveResultRow({
  result,
  me,
  words,
}: {
  result: DriveSearchResult;
  me: DriveMe;
  words: readonly string[];
}) {
  const { t, relativeTime } = useI18n();
  const { item, snippet, path } = result;
  const place = path.length > 0 ? path.join(" / ") : t(item.ownerId === me.id ? "files.title" : "drive.search.shared");
  return (
    <Link to={item.kind === "folder" ? `/drive/f/${item.id}` : `/drive/i/${item.id}`} className="li search-result">
      <span className={`drive-kind ${item.kind}${item.teamFolder ? " team" : ""}`} aria-hidden="true">
        <KindIcon item={item} />
      </span>
      <span className="search-result-body">
        <span className="tt">
          <Highlighted text={item.title} words={words} />
        </span>
        <span className="sr-only">{t(kindLabel[item.kind])}</span>
        {snippet ? (
          <span className="dd search-snippet">
            <Highlighted text={snippet} words={words} />
          </span>
        ) : null}
        <span className="search-meta">
          <HardDrivesIcon size={13} aria-hidden="true" />
          <span>
            {place} · {ownerLabel(item, me, t)} · {relativeTime(item.updatedAt)}
          </span>
        </span>
      </span>
    </Link>
  );
}

export function LocalResultRow({ result, words }: { result: LocalResult; words: readonly string[] }) {
  const { t, relativeTime } = useI18n();
  const { conversation, snippet } = result;
  const [menu, setMenu] = useState<MenuPoint | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  if (renaming) {
    return (
      <div className="li search-result-rename">
        <ConversationRename conversation={conversation} onDone={() => setRenaming(false)} />
      </div>
    );
  }
  return (
    <div
      className={`li search-result-row${menu ? " menu-open" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu(menuPointOf(event));
      }}
    >
      <Link to={`/c/${conversation.id}`} className="search-result search-result-link">
        <span className="drive-kind conversation" aria-hidden="true">
          <ChatIcon size={16} />
        </span>
        <span className="search-result-body">
          <span className="tt">
            <Highlighted text={conversation.title || t("chat.untitled")} words={words} />
          </span>
          {snippet ? (
            <span className="dd search-snippet">
              <Highlighted text={snippet} words={words} />
            </span>
          ) : null}
          <span className="search-meta">
            <LaptopIcon size={13} aria-hidden="true" />
            <span>
              {t("drive.search.local")} · {relativeTime(conversation.updatedAt)}
            </span>
          </span>
        </span>
        {conversation.pinned ? (
          <span className="rec-pin search-pin" role="img" aria-label={t("chat.pinned")} title={t("chat.pinned")}>
            <PushPinIcon size={13} weight="fill" />
          </span>
        ) : null}
      </Link>
      <button
        type="button"
        className="ib search-result-more"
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
          onClose={() => setMenu(null)}
        />
      ) : null}
      {moving ? <ConversationProjectDialog conversation={conversation} onClose={() => setMoving(false)} /> : null}
    </div>
  );
}
