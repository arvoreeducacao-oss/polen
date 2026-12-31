import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { RoomPresence, useHere } from "../../screens/drive/document-room.tsx";
import type { RoomUser } from "../../screens/work/editable/document/document-room.ts";
import { feel } from "../touch.ts";
import type { Writing } from "../writing.ts";

export function WritingDone({ writing }: { writing: Writing }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="ph-bt go ph-writing-done"
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        feel("tap");
        writing.done();
      }}
    >
      {t("common.done")}
    </button>
  );
}

export function WritingTop({
  writing,
  state,
  extra = null,
  people = [],
}: {
  writing: Writing;
  state: ReactNode;
  extra?: ReactNode;
  people?: readonly RoomUser[];
}) {
  const here = useHere(people);
  return (
    <div className="ph-item-top">
      <div className="ph-room-title">
        <div className="ph-pill ph-glass ph-here">
          {here.label ? (
            <>
              <RoomPresence people={people} />
              <span className="ph-cut" aria-hidden="true">
                {here.label}
              </span>
            </>
          ) : (
            <span className="ph-cut">{state}</span>
          )}
        </div>
      </div>
      {extra}
      <WritingDone writing={writing} />
    </div>
  );
}
