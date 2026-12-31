import { useCallback, useState } from "react";
import { Navigate, useParams } from "react-router";
import type { DriveItem, DriveMe } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";
import { useOffline } from "../../lib/offline.ts";
import { useDriveItem } from "../../screens/drive/api.ts";
import { useDriveGate } from "../../screens/drive/drive-gate.tsx";
import { DriveItemScreen, ItemView, type SideTab } from "../../screens/drive/item-screen.tsx";
import { offlineViewer } from "../../screens/drive/offline.tsx";
import { useRecordOpen } from "../../screens/drive/shortcuts.ts";
import { ClosedDrive, DriveFailed, DriveOffline } from "../drive/drive-parts.tsx";
import { folderPath, homePath } from "../drive/paths.ts";
import { PhoneRoom } from "../room.tsx";
import { ItemClosed } from "./item-closed.tsx";
import { ItemLoading } from "./item-loading.tsx";
import { ItemRoom } from "./item-room.tsx";

const closedStatuses: ReadonlySet<number> = new Set([403, 404]);

export function PhoneItemScreen() {
  const { itemId = "" } = useParams();
  const item = useDriveItem(itemId);
  const gate = useDriveGate();
  const offline = useOffline();
  const [sideFor, setSideFor] = useState<{ itemId: string; tab: SideTab } | null>(null);
  const { data, error, refetch } = item;
  useRecordOpen(data);
  const look = useCallback(() => void refetch(), [refetch]);
  if (data?.kind === "folder") return <Navigate to={folderPath(data.id)} replace />;
  if (data?.kind === "screens") return <DriveItemScreen />;
  const view = (shown: DriveItem, me: DriveMe) => (
    <ItemView
      key={shown.id}
      item={shown}
      me={me}
      side={sideFor?.itemId === itemId ? sideFor.tab : null}
      onSide={(tab) => setSideFor(tab ? { itemId, tab } : null)}
      Frame={ItemRoom}
    />
  );
  if (gate.state === "loading") return <ItemLoading />;
  if (gate.state === "unreachable" && data?.offlineCopyOf) return view(data, offlineViewer(data));
  if (gate.state === "ready") {
    if (error instanceof ApiError && closedStatuses.has(error.status))
      return <ItemClosed key={itemId} itemId={itemId} onLook={look} />;
    if (data) return view(data, gate.me);
    if (item.isLoading && !offline) return <ItemLoading />;
  }
  return (
    <PhoneRoom parent={homePath}>
      {offline ? (
        <DriveOffline />
      ) : gate.state === "ready" ? (
        <DriveFailed error={error} onRetry={refetch} />
      ) : (
        <ClosedDrive gate={gate} />
      )}
    </PhoneRoom>
  );
}
