import { createPortal } from "react-dom";
import type { CodeFolder } from "@polen/shared";
import { useSessionPlace } from "../screens/code/capabilities.ts";
import { FolderDialog } from "../screens/code/folder-dialog.tsx";
import { useBackCloses } from "./back-guard.tsx";

export function AddFolderDialog({ onAdded, onClose }: { onAdded: (folder: CodeFolder) => void; onClose: () => void }) {
  const place = useSessionPlace();
  useBackCloses(true, onClose);
  return createPortal(
    <FolderDialog
      cloud={place === "cloud"}
      onClose={onClose}
      onAdded={(folder) => {
        onAdded(folder);
        onClose();
      }}
    />,
    document.body,
  );
}
