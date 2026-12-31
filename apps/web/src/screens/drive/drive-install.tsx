import { isInstallableArtifactKind, type DriveItem, type DriveManifest } from "@polen/shared";
import { desktopPlatform } from "../../lib/keyboard.ts";
import { InstallAppButton } from "../apps/install-dialog.tsx";
import { useArtifact } from "../work/artifacts/api.ts";
import { useDriveLinks } from "./api.ts";

export function DriveInstallButton({ item, manifest }: { item: DriveItem; manifest: DriveManifest | undefined }) {
  const installable =
    item.kind === "artifact" &&
    manifest?.kind === "artifact" &&
    isInstallableArtifactKind(manifest.artifactKind) &&
    desktopPlatform() !== null;
  const links = useDriveLinks(installable);
  const localId = installable
    ? (links.data?.find((link) => link.kind === "artifact" && link.itemId === item.id)?.localId ?? null)
    : null;
  const artifact = useArtifact(localId).data?.artifact;
  if (!artifact) return null;
  return <InstallAppButton artifact={artifact} />;
}
