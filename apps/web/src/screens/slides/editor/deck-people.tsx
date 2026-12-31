import type { CSSProperties } from "react";
import { DrivePersonAvatar } from "../../../components/company-person-avatar.tsx";
import { Rastro, RastroSeal } from "../../../components/rastro.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { personColor, type DeckPerson } from "../../work/editable/presentation/deck-presence.ts";
import { firstName } from "../../work/editable/spreadsheet/sheet-presence.ts";
import type { Frame } from "../blueprint.ts";
import "./deck-people.css";

const shownFaces = 3;

export function usePersonName(): (person: DeckPerson) => string {
  const { t } = useI18n();
  return (person) => (person.user.model ? t("app.name") : firstName(person.user.name) || t("drive.room.someone"));
}

export function ThumbPeople({
  people,
  className = "deck-thumb-people",
  style,
}: {
  people: readonly DeckPerson[];
  className?: string;
  style?: CSSProperties;
}) {
  if (people.length === 0) return null;
  return (
    <span className={className} style={style} aria-hidden="true">
      {people.slice(0, shownFaces).map((person) => (
        <span
          key={person.key}
          className="deck-thumb-face"
          style={{ "--person": personColor(person.user) } as CSSProperties}
        >
          {person.user.model ? (
            <RastroSeal size={18} radius={999} />
          ) : (
            <DrivePersonAvatar personId={person.user.personId} name={person.user.name} />
          )}
        </span>
      ))}
      {people.length > shownFaces ? <span className="deck-thumb-more">+{people.length - shownFaces}</span> : null}
    </span>
  );
}

type PeopleOnPiece = { id: string; frame: Frame; people: DeckPerson[] };

function groupByPiece(people: readonly DeckPerson[], frameOf: (id: string) => Frame | null): PeopleOnPiece[] {
  const groups = new Map<string, PeopleOnPiece>();
  for (const person of people) {
    for (const id of person.selected) {
      const frame = frameOf(id);
      if (!frame) continue;
      const group = groups.get(id);
      if (group) group.people.push(person);
      else groups.set(id, { id, frame, people: [person] });
    }
  }
  return [...groups.values()];
}

export function SlidePeople({
  people,
  scale,
  frameOf,
}: {
  people: readonly DeckPerson[];
  scale: number;
  frameOf: (id: string) => Frame | null;
}) {
  const nameOf = usePersonName();
  if (scale === 0) return null;
  return (
    <div className="deck-people" aria-hidden="true">
      {groupByPiece(people, frameOf).map(({ id, frame, people: here }) => {
        const [first] = here;
        if (!first) return null;
        return (
          <span
            key={id}
            className="deck-person"
            style={
              {
                "--person": personColor(first.user),
                left: frame.x * scale,
                top: frame.y * scale,
                width: frame.w * scale,
                height: frame.h * scale,
              } as CSSProperties
            }
          >
            <span className="deck-person-names">
              {here.map((person) => (
                <span
                  key={person.key}
                  className={person.user.model ? "deck-person-name model" : "deck-person-name"}
                  style={{ "--person": personColor(person.user) } as CSSProperties}
                >
                  {person.user.model ? <Rastro size={11} /> : null}
                  {nameOf(person)}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </div>
  );
}
