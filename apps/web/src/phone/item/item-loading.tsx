import { useParams } from "react-router";
import { useI18n } from "../../lib/i18n.tsx";
import { useKnownItemKind } from "../../screens/drive/full-page.ts";
import { ArtifactLoading } from "../../screens/drive/item-skeleton.tsx";
import { knownArtifactKind } from "../../screens/drive/known-artifact-kind.ts";
import { ScreensSkeleton } from "../../screens/drive/screens-chrome.tsx";
import { homePath } from "../drive/paths.ts";
import { PhoneRoom } from "../room.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import "../chat/chat.css";
import "./item.css";

export function ItemLoading() {
  const { t } = useI18n();
  const { itemId } = useParams();
  const kind = useKnownItemKind(itemId);
  if (kind === "screens")
    return (
      <main className="main">
        <ScreensSkeleton />
      </main>
    );
  const label = t("phoneScreens.item.loading");
  return (
    <PhoneRoom
      parent={homePath}
      className="ph-item-room"
      title={
        <span className="ph-pill ph-glass ph-item-pill-loading" aria-hidden="true">
          <span className="skeleton" />
        </span>
      }
    >
      {kind === "conversation" ? (
        <div className="ph-item-body" data-flow="fit">
          <PhoneListSkeleton label={label} />
        </div>
      ) : (
        <div className="ph-item-body" data-flow="under">
          <p className="sr-only" role="status">
            {label}
          </p>
          <ArtifactLoading kind={knownArtifactKind(itemId)} />
        </div>
      )}
    </PhoneRoom>
  );
}
