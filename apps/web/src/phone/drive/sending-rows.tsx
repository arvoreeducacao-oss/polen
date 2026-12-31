import { XIcon } from "@phosphor-icons/react";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { categoryFromName } from "../../screens/files/my-files.ts";
import { feel } from "../touch.ts";
import { DriveSection } from "./drive-parts.tsx";
import { FileTile } from "./tiles.tsx";
import { uploads, useUploads, type SendingFile, type UploadProblem } from "./uploads.ts";

const problems: Record<UploadProblem, MessageKey> = {
  offline: "phoneScreens.drive.sendOffline",
  too_large: "phoneScreens.drive.sendTooLarge",
  not_sent: "phoneScreens.drive.sendFailed",
  not_saved: "phoneScreens.drive.sendNotSaved",
};

function SendingRow({ file }: { file: SendingFile }) {
  const { t } = useI18n();
  const { id, name, share, problem } = file;
  const percent = Math.round(share * 100);
  return (
    <li className="ph-led ph-file">
      <div className="ph-item">
        <FileTile file={{ category: categoryFromName(name), local: null }} />
        <span className="ph-grow">
          <span className="ph-item-title ph-cut">{name}</span>
          {problem ? (
            <span className="ph-item-line" role="alert">
              {t(problems[problem])}
            </span>
          ) : (
            <span
              className="ph-file-share"
              role="progressbar"
              aria-label={name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <i style={{ transform: `scaleX(${share})` }} />
            </span>
          )}
        </span>
      </div>
      {problem && problem !== "too_large" ? (
        <button
          type="button"
          className="ph-file-act"
          onClick={() => {
            feel("tap");
            void uploads.retry(id);
          }}
        >
          {t("common.retry")}
        </button>
      ) : null}
      <button
        type="button"
        className="ph-hit ph-file-more"
        aria-label={t(problem ? "phoneScreens.drive.sendDrop" : "phoneScreens.drive.sendStop", { name })}
        onClick={() => {
          feel("tap");
          uploads.drop(id);
        }}
      >
        <XIcon size={20} weight="bold" aria-hidden="true" />
      </button>
    </li>
  );
}

export function SendingRows({ folderId }: { folderId?: string }) {
  const { t } = useI18n();
  const files = useUploads().filter((file) => folderId === undefined || file.parentId === folderId);
  if (files.length === 0) return null;
  return (
    <DriveSection id="sending" title={t("phoneScreens.drive.sending")} count={files.length}>
      <ul className="ph-chats">
        {files.map((file) => (
          <SendingRow key={file.id} file={file} />
        ))}
      </ul>
    </DriveSection>
  );
}
