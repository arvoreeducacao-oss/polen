import type { DriveStatus } from "@polen/shared";

const lostDeviceCodes = new Set(["device_revoked", "signed_out"]);

export function isLostDevice(code: string): boolean {
  return lostDeviceCodes.has(code);
}

type BlockedState = Exclude<DriveStatus["state"], "ready">;

export function shownDriveState(state: BlockedState, accountRemoved: boolean): BlockedState {
  return accountRemoved ? "device_revoked" : state;
}
