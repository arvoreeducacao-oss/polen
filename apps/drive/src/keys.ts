import { deriveDriveKey } from "@polen/identity";
import { deriveDesktopDriveKey, deviceLabel, type DeviceKeyResolver } from "@polen/identity/device";

export function driveKeyResolver(driveMasterKey: Buffer): DeviceKeyResolver {
  const keys = new Map<string, Buffer>();
  return (device) => {
    if (device.kind === "service") return null;
    const label = `${device.kind}:${deviceLabel(device)}`;
    const known = keys.get(label);
    if (known) return known;
    const key =
      device.kind === "desktop"
        ? deriveDesktopDriveKey(driveMasterKey, device)
        : deriveDriveKey(driveMasterKey, device.name);
    if (keys.size >= 10_000) keys.clear();
    keys.set(label, key);
    return key;
  };
}
