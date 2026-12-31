import { CommandType } from "@univerjs/core";
import type { FUniver } from "@univerjs/core/facade";
import { useEffect, useMemo, useState, type CSSProperties, type RefObject } from "react";
import { Rastro } from "../../../../components/rastro.tsx";
import { useI18n } from "../../../../lib/i18n.tsx";
import type { CellBox } from "./cell-box.ts";
import { placeCells } from "./sheet-cell-boxes.ts";
import { firstName, type SheetPerson } from "./sheet-presence.ts";

type PeopleAtCell = { target: string; people: SheetPerson[] };

const noBoxes = new Map<string, CellBox>();

function groupByCell(people: readonly SheetPerson[]): PeopleAtCell[] {
  const groups = new Map<string, SheetPerson[]>();
  for (const person of people) {
    const group = groups.get(person.target);
    if (group) group.push(person);
    else groups.set(person.target, [person]);
  }
  return [...groups].map(([target, at]) => ({ target, people: at }));
}

function personColor(person: SheetPerson): string {
  return person.user.model ? "var(--accent)" : `var(--${person.user.hue})`;
}

export function SheetPeople({
  api,
  stage,
  people,
  revision,
}: {
  api: FUniver | null;
  stage: RefObject<HTMLElement | null>;
  people: readonly SheetPerson[];
  revision: string;
}) {
  const { t } = useI18n();
  const cells = useMemo(() => groupByCell(people), [people]);
  const [boxes, setBoxes] = useState<ReadonlyMap<string, CellBox>>(noBoxes);

  useEffect(() => {
    const node = stage.current;
    if (!api || !node || cells.length === 0) {
      setBoxes(noBoxes);
      return;
    }
    const targets = cells.map((cell) => cell.target);
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setBoxes(new Map(placeCells(api, node, targets).map(({ id, box }) => [id, box]))),
      );
    };
    measure();
    const subscriptions = [
      api.addEvent(api.Event.Scroll, measure),
      api.addEvent(api.Event.SheetZoomChanged, measure),
      api.addEvent(api.Event.ActiveSheetChanged, measure),
      api.addEvent(api.Event.CommandExecuted, (event) => {
        if (event.type === CommandType.MUTATION) measure();
      }),
    ];
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const subscription of subscriptions) subscription.dispose();
    };
  }, [api, stage, cells, revision]);

  if (boxes.size === 0) return null;
  return (
    <div className="sheet-people" aria-hidden="true">
      {cells.map(({ target, people: here }) => {
        const box = boxes.get(target);
        const [first] = here;
        if (!box || !first) return null;
        return (
          <span
            key={target}
            className="sheet-person"
            style={
              {
                "--person": personColor(first),
                transform: `translate(${box.left}px, ${box.top}px)`,
                width: box.width,
                height: box.height,
              } as CSSProperties
            }
          >
            <span className="sheet-person-names">
              {here.map((person) => (
                <span
                  key={person.key}
                  className={person.user.model ? "sheet-person-name model" : "sheet-person-name"}
                  style={{ "--person": personColor(person) } as CSSProperties}
                >
                  {person.user.model ? <Rastro size={11} /> : null}
                  {person.user.model ? t("app.name") : firstName(person.user.name) || t("drive.room.someone")}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </div>
  );
}
