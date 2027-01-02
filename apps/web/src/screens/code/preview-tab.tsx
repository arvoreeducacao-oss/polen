import { ArrowClockwiseIcon, ArrowSquareOutIcon, BrowserIcon } from "../../components/icons.tsx";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { isLocalPreviewUrl } from "@polen/shared";
import { EmptyState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { codeApi, codeKeys } from "./api.ts";

export function normalizePreview(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^\d{2,5}$/.test(trimmed)
    ? `http://localhost:${trimmed}`
    : /^https?:\/\//.test(trimmed)
      ? trimmed
      : `http://${trimmed}`;
  if (!isLocalPreviewUrl(candidate)) return null;
  return candidate.replace("0.0.0.0", "localhost");
}

export function PreviewTab({ sessionId }: { sessionId: string }) {
  const { t } = useI18n();
  const inputId = useId();
  const previews = useQuery({
    queryKey: codeKeys.previews(sessionId),
    queryFn: async () => (await codeApi.previews(sessionId)).urls,
    refetchInterval: 4000,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [reload, setReload] = useState(0);
  const detected = useMemo(() => previews.data ?? [], [previews.data]);

  useEffect(() => {
    if (!url && detected[0]) {
      setUrl(detected[0]);
      setTyped(detected[0]);
    }
  }, [detected, url]);

  const go = (value: string) => {
    const next = normalizePreview(value);
    if (!next) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setUrl(next);
    setTyped(next);
    setReload((count) => count + 1);
  };

  return (
    <div className="code-preview">
      <form
        className="row code-preview-bar"
        onSubmit={(event) => {
          event.preventDefault();
          go(typed);
        }}
      >
        <button
          type="button"
          className="ib"
          aria-label={t("code.preview.reload")}
          disabled={!url}
          onClick={() => setReload((count) => count + 1)}
        >
          <ArrowClockwiseIcon size={16} />
        </button>
        <label className="sr-only" htmlFor={inputId}>
          {t("code.preview.address")}
        </label>
        <input
          id={inputId}
          className={`field mono code-preview-input${invalid ? " err" : ""}`}
          placeholder={t("code.preview.placeholder")}
          value={typed}
          list={`${inputId}-list`}
          onChange={(event) => {
            setTyped(event.target.value);
            setInvalid(false);
          }}
        />
        <datalist id={`${inputId}-list`}>
          {detected.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
        {url ? (
          <a
            className="ib"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("code.preview.openOutside")}
          >
            <ArrowSquareOutIcon size={16} />
          </a>
        ) : null}
      </form>
      {invalid ? (
        <p className="help err code-preview-help" role="alert">
          {t("code.preview.onlyLocal")}
        </p>
      ) : null}
      {url ? (
        <iframe
          key={`${url}-${reload}`}
          className="code-preview-frame"
          src={url}
          title={t("code.preview.frame")}
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
          referrerPolicy="no-referrer"
        />
      ) : (
        <EmptyState icon={<BrowserIcon size={24} />} title={t("code.preview.empty")}>
          <p className="sub2">{t("code.preview.emptyHelp")}</p>
        </EmptyState>
      )}
    </div>
  );
}
