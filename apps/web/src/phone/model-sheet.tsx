import type { ModelSelection } from "@polen/shared";
import { ModelPage } from "./composer/add-pages.tsx";
import { ChoiceRow } from "./rows.tsx";
import { Sheet } from "./sheet.tsx";

export function ModelSheet({
  title,
  none,
  value,
  otherThan,
  onPick,
  onClose,
}: {
  title: string;
  none: string;
  value: ModelSelection | null;
  otherThan?: string | null;
  onPick: (model: ModelSelection | null) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      {(close) => {
        const pick = (model: ModelSelection | null) => {
          onPick(model);
          close();
        };
        return (
          <ModelPage
            value={{ model: value, effort: null, compareWith: null }}
            comparing={false}
            noAuto
            first={<ChoiceRow label={none} chosen={value === null} onPick={() => pick(null)} />}
            offers={otherThan ? ({ connectionId }) => connectionId !== otherThan : undefined}
            onPick={({ model }) => pick(model)}
          />
        );
      }}
    </Sheet>
  );
}
