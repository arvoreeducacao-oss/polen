import { CircleNotchIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { ComposeIcon } from "../../../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { ArtifactSummary } from "@polen/shared";
import { useI18n } from "../../../../lib/i18n.tsx";
import { artifactApi, artifactKeys } from "../../artifacts/api.ts";

export function useMakeDocument(artifact: ArtifactSummary, version: number) {
  const client = useQueryClient();
  const [, setParams] = useSearchParams();
  return useMutation({
    mutationFn: () => artifactApi.makeDocument(artifact.id, version),
    onSuccess: async ({ artifact: created }) => {
      await client.invalidateQueries({ queryKey: artifactKeys.all });
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set("artifact", created.id);
          next.set("v", "1");
          return next;
        },
        { replace: true },
      );
    },
  });
}

export function MakeDocumentButton({ artifact, version }: { artifact: ArtifactSummary; version: number }) {
  const { t } = useI18n();
  const make = useMakeDocument(artifact, version);
  const help = make.isError ? t("work.document.makeFailed") : t("work.document.makeHelp");
  return (
    <button
      className={make.isError ? "btn sm make-document-failed" : "btn sm"}
      disabled={make.isPending}
      onClick={() => make.mutate()}
      title={help}
      aria-label={help}
    >
      {make.isPending ? (
        <CircleNotchIcon size={15} className="spin" />
      ) : make.isError ? (
        <WarningCircleIcon size={15} />
      ) : (
        <ComposeIcon size={15} />
      )}
      <span className="label-wide">{t("work.document.make")}</span>
    </button>
  );
}
