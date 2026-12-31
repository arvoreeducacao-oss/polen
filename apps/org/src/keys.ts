import { deriveOrgKey, deriveServiceKey } from "@polen/identity";
import { deriveDesktopOrgKey, type DeviceKeyResolver } from "@polen/identity/device";

export function orgKeyResolver(orgMasterKey: Buffer): DeviceKeyResolver {
  return (device) => {
    if (device.kind === "desktop") return deriveDesktopOrgKey(orgMasterKey, device);
    return device.kind === "computer" ? deriveOrgKey(orgMasterKey, device.name) : null;
  };
}

export function serviceKeyResolver(orgMasterKey: Buffer): DeviceKeyResolver {
  const driveKey = deriveServiceKey(orgMasterKey, "drive");
  const gatewayKey = deriveServiceKey(orgMasterKey, "gateway");
  const meetingsKey = deriveServiceKey(orgMasterKey, "meetings");
  return (device) => {
    if (device.kind !== "service") return null;
    if (device.name === "drive") return driveKey;
    if (device.name === "meetings") return meetingsKey;
    return device.name === "gateway" ? gatewayKey : null;
  };
}
