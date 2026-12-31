import { useState, type FormEvent, type HTMLAttributes } from "react";
import { renamedValue } from "../components/rename-field.tsx";
import { feel } from "./touch.ts";

export function NameForm({
  label,
  initial = "",
  placeholder,
  maxLength,
  inputMode,
  clears = false,
  submit,
  failed,
  onDone,
  onSave,
}: {
  label: string;
  initial?: string;
  placeholder?: string;
  maxLength: number;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  clears?: boolean;
  submit: string;
  failed: string;
  onDone: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const next = clears && initial && !draft.trim() ? "" : renamedValue(draft, initial, maxLength);
    if (next === null) return onDone();
    setState("saving");
    try {
      await onSave(next);
      feel("done");
      onDone();
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <form onSubmit={(event) => void save(event)}>
      <input
        className="ph-field"
        data-first-focus
        aria-label={label}
        aria-invalid={state === "failed" || undefined}
        enterKeyHint="done"
        inputMode={inputMode}
        autoCapitalize={inputMode === "url" ? "none" : undefined}
        maxLength={maxLength}
        placeholder={placeholder}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {failed}
        </p>
      ) : null}
      <button className="ph-bt go full" disabled={(!draft.trim() && !clears) || state === "saving"}>
        {submit}
      </button>
    </form>
  );
}
