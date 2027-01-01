import type { SuggestionMenuProps } from "@blocknote/react";
import { UserCircleDashedIcon } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { PersonAvatar } from "../../../../components/person-avatar.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import { keepInBox } from "./document-place.ts";
import { FileIcon } from "./file-links.tsx";
import type { MentionChoice } from "./mention-choices.ts";
import type { FileCandidate } from "./mention-files.ts";
import type { MentionCandidate } from "./mention.tsx";

function PersonOption({ person }: { person: MentionCandidate }) {
  const { t } = useI18n();
  return (
    <>
      <PersonAvatar seed={person.personId} name={person.name} picture={person.picture} className="av s" />
      <span className="document-mention-text">
        <span>{person.name}</span>
        {person.reachable === false ? (
          <span className="document-mention-sub">{t("work.document.mention.noAccess")}</span>
        ) : null}
      </span>
    </>
  );
}

const placeLabels = { mine: "files.place.mine", shared: "files.tree.shared", company: "files.tree.company" } as const;

function FileOption({ file }: { file: FileCandidate }) {
  const { t } = useI18n();
  return (
    <>
      <FileIcon category={file.category} size={18} />
      <span className="document-mention-text">
        <span className="document-mention-title">{file.title}</span>
        <span className="document-mention-sub">
          {typeof file.place === "string" ? t(placeLabels[file.place]) : file.place.name}
        </span>
      </span>
    </>
  );
}

export function MentionMenu({ items, selectedIndex, loadingState, onItemClick }: SuggestionMenuProps<MentionChoice>) {
  const { t } = useI18n();
  const menu = useRef<HTMLDivElement>(null);
  const people = items.filter((item) => item.person).length;
  useEffect(() => {
    const box = menu.current;
    const chosen = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box && chosen) keepInBox(box, chosen);
  }, [selectedIndex]);
  if (items.length === 0) {
    if (loadingState !== "loaded") return null;
    return (
      <div className="document-mention-menu" role="status">
        <div className="document-mention-none">
          <UserCircleDashedIcon size={18} />
          <span>{t("work.document.mention.nothing")}</span>
        </div>
      </div>
    );
  }
  const option = (item: MentionChoice, index: number) => (
    <div
      key={item.person?.personId ?? item.file?.id}
      role="option"
      aria-selected={index === selectedIndex}
      className={`document-mention-option${index === selectedIndex ? " on" : ""}${
        item.person?.reachable === false ? " off" : ""
      }`}
      onMouseDown={(event) => {
        event.preventDefault();
        onItemClick?.(item);
      }}
    >
      {item.person ? <PersonOption person={item.person} /> : <FileOption file={item.file} />}
    </div>
  );
  const sections = [
    { label: t("work.document.mention.people"), from: 0, to: people },
    { label: t("work.document.mention.files"), from: people, to: items.length },
  ].filter(({ from, to }) => to > from);
  return (
    <div className="document-mention-menu" role="listbox" aria-label={t("work.document.mention.choices")} ref={menu}>
      {sections.map(({ label, from, to }) => (
        <div key={label} role="group" aria-label={label}>
          <div className="document-mention-head" aria-hidden="true">
            {label}
          </div>
          {items.slice(from, to).map((item, at) => option(item, from + at))}
        </div>
      ))}
    </div>
  );
}
