import { CaretLeftIcon, DotsThreeIcon } from "@phosphor-icons/react";
import { FileDashedIcon } from "../../components/icons.tsx";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { ArtifactKind } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { ArtifactLoading } from "../../screens/drive/item-skeleton.tsx";
import { EditorLeadContext } from "../../screens/work/editable/editor-lead.ts";
import { DriveOffline } from "../drive/drive-parts.tsx";
import { homePath } from "../drive/paths.ts";
import { LatePill } from "../late-pill.tsx";
import { useLeave } from "../leave.ts";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { PhoneBlank, PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { useWriting } from "../writing.ts";
import type { ItemFlow } from "./item-shape.ts";
import { NamePill } from "./item-top.tsx";
import { TextTools } from "./text-tools.tsx";
import { useTitleGone } from "./title-gone.ts";
import { WritingTop } from "./writing-top.tsx";
import "../../screens/drive/drive.css";
import "../../screens/files/files.css";
import "../chat/chat.css";
import "../composer/phone-composer.css";
import "../drive/drive.css";
import "../file/file.css";
import "./item.css";

export function LocalRoom({
  title,
  line,
  place,
  lead = null,
  loud = false,
  flow,
  dock = null,
  asksCells = false,
  sheets,
  onMore,
  children,
}: {
  title: string;
  line: ReactNode;
  place: string;
  lead?: ReactNode;
  loud?: boolean;
  flow: ItemFlow;
  dock?: ReactNode;
  asksCells?: boolean;
  sheets?: ReactNode;
  onMore: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const leave = useLeave(homePath);
  const { gone, follow } = useTitleGone(place);
  const writing = useWriting();
  return (
    <PhoneRoom
      parent={homePath}
      className={writing ? "ph-item-room ph-writing" : "ph-item-room"}
      top={
        writing ? (
          <WritingTop writing={writing} state={line} />
        ) : (
          <div className="ph-item-top">
            <RoomButton label={t("common.back")} onClick={leave}>
              <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
            </RoomButton>
            <div className="ph-room-title">
              {lead && !loud ? <LatePill title={title} shown={gone} /> : <NamePill title={title} line={line} />}
            </div>
            <RoomButton
              label={t("drive.more", { title })}
              opens="dialog"
              onClick={() => {
                feel("tap");
                onMore();
              }}
            >
              <DotsThreeIcon size={22} weight="bold" aria-hidden="true" />
            </RoomButton>
          </div>
        )
      }
      dock={writing ? null : dock}
    >
      <TextTools asksCells={asksCells}>
        <EditorLeadContext.Provider value={lead}>
          <div className="ph-item-body" data-flow={flow} onScrollCapture={follow}>
            {children}
          </div>
        </EditorLeadContext.Provider>
      </TextTools>
      {sheets}
    </PhoneRoom>
  );
}

export function LocalLoading({ kind }: { kind: ArtifactKind | null }) {
  const { t } = useI18n();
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
      <div className="ph-item-body" data-flow="under">
        <p className="sr-only" role="status">
          {t("phoneScreens.item.loading")}
        </p>
        <ArtifactLoading kind={kind} />
      </div>
    </PhoneRoom>
  );
}

function LocalMissing() {
  const { t } = useI18n();
  return (
    <PhoneBlank icon={<FileDashedIcon size={30} weight="bold" />} title={t("files.page.missing")}>
      <Link className="ph-bt" to={homePath} replace onClick={() => feel("tap")}>
        {t("files.page.backToFiles")}
      </Link>
    </PhoneBlank>
  );
}

export function LocalClosed({
  missing = false,
  error,
  onRetry,
}: {
  missing?: boolean;
  error: unknown;
  onRetry: () => Promise<{ isError: boolean }>;
}) {
  const { t } = useI18n();
  const offline = useOffline();
  const gone = missing || (error instanceof ApiError && error.status === 404);
  return (
    <PhoneRoom parent={homePath}>
      {gone ? (
        <LocalMissing />
      ) : offline ? (
        <DriveOffline />
      ) : (
        <PhoneListError
          error={error}
          title={t("phoneScreens.item.failed")}
          text={t("phoneScreens.drive.failedHelp")}
          onRetry={onRetry}
        />
      )}
    </PhoneRoom>
  );
}
