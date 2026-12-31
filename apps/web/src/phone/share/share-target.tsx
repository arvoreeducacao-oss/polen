import { useRef, useState } from "react";
import type { DriveItem } from "@polen/shared";
import { useDriveItem, useDriveLink } from "../../screens/drive/api.ts";
import type { SaveTarget } from "../../screens/drive/save-dialog.tsx";
import { SaveSheet } from "./save-sheet.tsx";
import { ShareSheet } from "./share-sheet.tsx";

export function SaveAndShare({
  target,
  item,
  onClose,
}: {
  target: SaveTarget;
  item: DriveItem | null;
  onClose: () => void;
}) {
  const [shared, setShared] = useState(item);
  const saved = useRef<DriveItem | null>(null);
  if (shared) return <ShareSheet item={shared} onClose={onClose} />;
  return (
    <SaveSheet
      target={target}
      onSaved={(made) => {
        saved.current = made;
      }}
      onClose={() => (saved.current ? setShared(saved.current) : onClose())}
    />
  );
}

export function ShareTarget({ target, onClose }: { target: SaveTarget; onClose: () => void }) {
  const link = useDriveLink(target.kind, target.id, true);
  const itemId = link.data?.itemId;
  const item = useDriveItem(itemId);
  const [settled, setSettled] = useState(false);
  const ready = !link.isLoading && (!itemId || Boolean(item.data) || item.isError);
  if (ready && !settled) setSettled(true);
  return settled ? <SaveAndShare target={target} item={item.data ?? null} onClose={onClose} /> : null;
}
