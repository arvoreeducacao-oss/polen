import { XIcon } from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import type { CodeFolder, FolderSuggestion } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

export function FolderDialog({
  cloud = false,
  initialPath = "~/",
  onClose,
  onAdded,
}: {
  cloud?: boolean;
  initialPath?: string;
  onClose: () => void;
  onAdded: (folder: CodeFolder) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const inputId = useId();
  const [path, setPath] = useState(initialPath);
  const [suggestions, setSuggestions] = useState<FolderSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void codeApi
        .suggest(path)
        .then((result) => {
          if (!cancelled) setSuggestions(result.suggestions);
        })
        .catch(() => {
          if (!cancelled) setSuggestions([]);
        });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [path]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const add = async (value: string) => {
    setSaving(true);
    setError(null);
    try {
      const result = await codeApi.addFolder(value);
      await client.invalidateQueries({ queryKey: codeKeys.folders });
      onAdded(result.folder);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.code : "unknown");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="code-scrim" role="presentation" onMouseDown={onClose}>
      <div
        className="code-dialog card"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${inputId}-title`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="row" style={{ marginBottom: 14 }}>
          <span className="h2" id={`${inputId}-title`}>
            {t("code.folder.title")}
          </span>
          <span className="sp" />
          <button className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>
        <label className="lbl" htmlFor={inputId}>
          {t(cloud ? "code.folder.labelCloud" : "code.folder.label")}
        </label>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void add(path);
          }}
        >
          <input
            id={inputId}
            className={`field mono${error ? " err" : ""}`}
            style={{ width: "100%" }}
            value={path}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              setPath(event.target.value);
              setError(null);
            }}
          />
          {error ? (
            <p className="help err" role="alert">
              {t(`code.error.${error}` as MessageKey)}
            </p>
          ) : (
            <p className="help">{t(cloud ? "code.folder.helpCloud" : "code.folder.help")}</p>
          )}
          <div className="code-suggestions" role="listbox" aria-label={t("code.folder.suggestions")}>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.path}
                type="button"
                role="option"
                aria-selected={false}
                className="menu-row"
                onClick={() => setPath(`${suggestion.path}/`)}
              >
                <FolderIcon size={16} className="muted" />
                <span className="mono">{suggestion.name}</span>
              </button>
            ))}
          </div>
          <div className="row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={saving || !path.trim()}>
              {t("code.folder.add")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
