import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";

export function renamedValue(draft: string, current: string, maxLength: number): string | null {
  const value = draft.trim().slice(0, maxLength).trim();
  return value && value !== current ? value : null;
}

export function RenameField({
  value,
  label,
  maxLength,
  className = "rec on rec-renaming",
  onSave,
  onDone,
}: {
  value: string;
  label: string;
  maxLength: number;
  className?: string;
  onSave: (value: string) => Promise<void>;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const [draft, setDraft] = useState(value);
  const rename = useMutation({
    mutationFn: onSave,
    onSuccess: onDone,
    onError: () => {
      finished.current = false;
    },
  });

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const save = () => {
    if (finished.current) return;
    finished.current = true;
    const next = renamedValue(draft, value, maxLength);
    if (next) rename.mutate(next);
    else onDone();
  };
  const cancel = () => {
    finished.current = true;
    onDone();
  };

  return (
    <div className={className}>
      <input
        ref={input}
        className="rec-rename"
        aria-label={label}
        aria-invalid={rename.isError || undefined}
        title={rename.isError ? t("chat.archiveFailed") : undefined}
        value={draft}
        maxLength={maxLength}
        disabled={rename.isPending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            save();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        onBlur={save}
      />
    </div>
  );
}
