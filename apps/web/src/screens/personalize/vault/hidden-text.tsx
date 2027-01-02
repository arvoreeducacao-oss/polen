import { EyeSlashIcon, ShieldCheckIcon } from "../../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { countHiddenSecrets, secretNamePattern, splitHiddenSecrets, type PastedSecret } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { pastedKey, vaultApi, vaultKey } from "./api.ts";

export function HiddenText({ text, variant }: { text: string; variant: "message" | "output" }) {
  const { t } = useI18n();
  const pieces = splitHiddenSecrets(text);
  if (pieces.every((piece) => piece.type === "text")) return <>{text}</>;
  const label = t(variant === "message" ? "vault.hidden.chip" : "vault.hidden.masked");
  return (
    <>
      {pieces.map((piece, index) =>
        piece.type === "text" ? (
          piece.text
        ) : (
          <span
            key={index}
            className={`hidden-key hidden-key-${variant}`}
            title={piece.name ?? undefined}
            data-el={variant === "message" ? "hidden-key" : "masked-value"}
          >
            <EyeSlashIcon size={variant === "message" ? 14 : 13} weight="bold" aria-hidden="true" />
            {piece.name && variant === "output" ? piece.name : label}
          </span>
        ),
      )}
    </>
  );
}

export function plainHiddenText(text: string, label: string): string {
  return splitHiddenSecrets(text)
    .map((piece) => (piece.type === "text" ? piece.text : `[${piece.name ?? label}]`))
    .join("");
}

export function hiddenCountOf(outputs: (string | null | undefined)[]): number {
  return outputs.reduce((sum, output) => sum + (output ? countHiddenSecrets(output) : 0), 0);
}

export function HiddenCount({ count }: { count: number }) {
  const { plural } = useI18n();
  if (count === 0) return null;
  return (
    <div className="hidden-count" data-el="masked-note">
      <ShieldCheckIcon size={15} weight="fill" aria-hidden="true" />
      {plural("vault.hidden.output", count)}
    </div>
  );
}

function pastedIds(text: string): string[] {
  return splitHiddenSecrets(text).flatMap((piece) =>
    piece.type === "hidden" && piece.pastedId ? [piece.pastedId] : [],
  );
}

type Outcome = { kind: "saved"; name: string } | { kind: "discarded" };

function PastedActions({ conversationId, ids }: { conversationId: string; ids: string[] }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const fieldId = useId();
  const pasted = useQuery({ queryKey: pastedKey(conversationId), queryFn: () => vaultApi.pasted(conversationId) });
  const [naming, setNaming] = useState<PastedSecret | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const held = (pasted.data?.pasted ?? []).filter((item) => ids.includes(item.id));

  if (outcome && held.length === 0) {
    return (
      <div className="pasted-notice done" role="status" data-el="hidden-notice">
        <ShieldCheckIcon size={17} weight="fill" className="pasted-notice-icon" aria-hidden="true" />
        <span>
          {outcome.kind === "saved" ? t("vault.hidden.saved", { name: outcome.name }) : t("vault.hidden.discarded")}
        </span>
      </div>
    );
  }
  const first = held[0];
  if (!first) return null;

  const refresh = () => client.invalidateQueries({ queryKey: vaultKey });
  const run = async (work: () => Promise<Outcome>) => {
    setBusy(true);
    setProblem(null);
    try {
      setOutcome(await work());
      setNaming(null);
      setName("");
      await refresh();
    } catch (error) {
      setProblem(error instanceof ApiError && error.status === 409 ? "vault.hidden.nameTaken" : "vault.hidden.failed");
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!naming || !secretNamePattern.test(name) || busy) return;
    const chosen = name;
    void run(async () => {
      await vaultApi.savePasted(naming.id, chosen);
      return { kind: "saved", name: chosen };
    });
  };
  const discard = () =>
    void run(async () => {
      await Promise.all(held.map((item) => vaultApi.dropPasted(item.id).catch(() => undefined)));
      return { kind: "discarded" };
    });

  return (
    <div className="pasted-notice" role="status" data-el="hidden-notice">
      <ShieldCheckIcon size={17} weight="fill" className="pasted-notice-icon" aria-hidden="true" />
      {naming ? (
        <>
          <label className="sr-only" htmlFor={fieldId}>
            {t("vault.hidden.nameLabel")}
          </label>
          <input
            id={fieldId}
            className="pasted-name"
            value={name}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            maxLength={64}
            aria-invalid={name.length > 0 && !secretNamePattern.test(name)}
            onChange={(event) => setName(event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))}
            onKeyDown={(event) => {
              if (event.key === "Enter") save();
              if (event.key === "Escape") setNaming(null);
            }}
          />
          <button type="button" className="btn g sm" onClick={() => setNaming(null)} disabled={busy}>
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn p sm"
            onClick={save}
            disabled={busy || !secretNamePattern.test(name)}
            data-el="hidden-save-confirm"
          >
            {t("vault.hidden.save")}
          </button>
        </>
      ) : (
        <>
          <span className="pasted-notice-text">{plural("vault.hidden.notice", held.length)}</span>
          <button type="button" className="btn g sm" onClick={discard} disabled={busy} data-el="hidden-discard">
            {t("vault.hidden.discard")}
          </button>
          <button
            type="button"
            className="btn p sm"
            onClick={() => {
              setProblem(null);
              setName(first.name);
              setNaming(first);
            }}
            disabled={busy}
            data-el="hidden-save"
          >
            {t("vault.hidden.save")}
          </button>
        </>
      )}
      {problem ? (
        <p className="help err pasted-notice-error" role="alert">
          {t(problem)}
        </p>
      ) : null}
    </div>
  );
}

export function PastedNotice({ conversationId, text }: { conversationId: string; text: string }) {
  const ids = pastedIds(text);
  if (ids.length === 0) return null;
  return <PastedActions conversationId={conversationId} ids={ids} />;
}
