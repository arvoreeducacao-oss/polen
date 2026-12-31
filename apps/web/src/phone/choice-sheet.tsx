import { ChoiceRow } from "./rows.tsx";
import { Sheet } from "./sheet.tsx";

export function ChoiceSheet<Value extends string | number>({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onPick: (value: Value) => void;
  onClose: () => void;
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      {(close) => (
        <div role="radiogroup" aria-label={title}>
          {options.map((option) => (
            <ChoiceRow
              key={option.value}
              label={option.label}
              chosen={option.value === value}
              onPick={() => {
                if (option.value !== value) onPick(option.value);
                close();
              }}
            />
          ))}
        </div>
      )}
    </Sheet>
  );
}
