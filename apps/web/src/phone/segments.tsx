import type { ReactNode } from "react";
import { feel } from "./touch.ts";

export function Segments<Value extends string>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly { value: Value; label: string; count?: ReactNode }[];
  value: Value;
  onPick: (value: Value) => void;
}) {
  return (
    <div className="ph-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => {
            if (option.value === value) return;
            feel("pick");
            onPick(option.value);
          }}
        >
          {option.label}
          {option.count === undefined ? null : <span className="ph-section-count num">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}
