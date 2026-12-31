import { useRef } from "react";
import { ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useFrameStorage } from "../work/artifacts/preview-storage.ts";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { useDriveItem, useDrivePreviewUrl, useDriveVersion } from "./api.ts";
import { driveItemStorageHost } from "./artifact-storage.ts";
import { driveFrameSandbox } from "./frame-sandbox.ts";

const playableKinds: ReadonlySet<string> = new Set(["html", "react"]);

export function LinkedPrototype({ itemId, name }: { itemId: string; name: string }) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const frame = useRef<HTMLIFrameElement>(null);
  useFrameStorage(itemId, driveItemStorageHost, frame);
  const item = useDriveItem(itemId);
  const number = item.data?.kind === "artifact" ? item.data.currentVersion : 0;
  const version = useDriveVersion(itemId, number);
  const manifest = version.data?.manifest;
  const playable = manifest?.kind === "artifact" && playableKinds.has(manifest.artifactKind);
  const url = useDrivePreviewUrl(itemId, number, theme, playable);
  const failed = [item, version, url].find((query) => query.error);
  if (failed) return <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />;
  if (item.data && (number === 0 || (manifest && !playable))) {
    return (
      <p className="design-player-note" role="status">
        {t("design.prototype.unsupported")}
      </p>
    );
  }
  if (!url.data) return <Loading />;
  return (
    <iframe
      ref={frame}
      key={url.data.url}
      className="design-player-page"
      title={name}
      src={url.data.url}
      sandbox={driveFrameSandbox(url.data.links)}
      referrerPolicy="no-referrer"
    />
  );
}
