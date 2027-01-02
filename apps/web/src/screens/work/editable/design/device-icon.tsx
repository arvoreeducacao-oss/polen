import type { DesignDevice } from "@polen/shared";
import { DesktopIcon, DeviceMobileIcon, DeviceTabletIcon, FrameCornersIcon } from "../../../../components/icons.tsx";

export function DeviceIcon({ device, size }: { device: DesignDevice; size: number }) {
  if (device === "phone") return <DeviceMobileIcon size={size} />;
  if (device === "tablet") return <DeviceTabletIcon size={size} />;
  if (device === "desktop") return <DesktopIcon size={size} />;
  return <FrameCornersIcon size={size} />;
}
