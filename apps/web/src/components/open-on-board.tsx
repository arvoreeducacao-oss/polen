import { CircleNotchIcon } from "@phosphor-icons/react";
import { ChalkboardSimpleIcon } from "./icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { artifactApi, artifactKeys } from "../screens/work/artifacts/api.ts";
import { artifactHref } from "../screens/work/artifacts/artifact-card.tsx";
import { useDiagramPlace } from "./diagram-place.tsx";

export function OpenOnBoardButton({ code, title }: { code: string; title: string }) {
  const { t } = useI18n();
  const place = useDiagramPlace();
  const navigate = useNavigate();
  const location = useLocation();
  const client = useQueryClient();
  const open = useMutation({
    mutationFn: () => artifactApi.boardFromMermaid({ mermaid: code, title, conversationId: place.conversationId }),
    onSuccess: async ({ artifact }) => {
      await client.invalidateQueries({ queryKey: artifactKeys.all });
      if (place.conversationId) navigate(artifactHref(location.pathname, location.search, artifact.id, 1));
      else navigate(`/files/${artifact.id}`);
    },
  });
  const help = open.isError ? t("chat.diagramOpenBoardFailed") : t("chat.diagramOpenBoardHelp");
  return (
    <>
      {open.isError ? (
        <span className="mermaid-note" role="alert">
          {t("chat.diagramOpenBoardFailed")}
        </span>
      ) : null}
      <button
        className="btn sm diagram-board"
        disabled={open.isPending}
        onClick={() => open.mutate()}
        title={help}
        aria-label={t("chat.diagramOpenBoard")}
      >
        {open.isPending ? <CircleNotchIcon size={14} className="spin" /> : <ChalkboardSimpleIcon size={14} />}
        <span>{t("chat.diagramOpenBoard")}</span>
      </button>
    </>
  );
}
