import {
  DesktopCallVerifier,
  deriveDesktopDriveKey,
  deriveDesktopOrgKey,
  signDeviceClaims,
  type DeviceCallClaims,
  type DeviceCallResult,
  type ServiceName,
} from "@polen/identity/device";
import type { Computers } from "./computers.ts";
import type { PersonStore } from "./push/store.ts";

export type DesktopCalls = {
  verify(input: { method: string; target: string; body: Uint8Array; header: string | null }): Promise<DeviceCallResult>;
  resign(service: ServiceName, claims: DeviceCallClaims, method: string, target: string): string | null;
  returnPort(state: string): Promise<number | null>;
};

export function createDesktopCalls(options: {
  store: PersonStore;
  computers: Computers;
  driveMasterKey: Buffer | null;
  orgMasterKey: Buffer | null;
  nowSeconds?: () => number;
}): DesktopCalls {
  const verifier = new DesktopCallVerifier({
    publicKeyFor: async (device) => {
      const state = await options.store.read(device.computer);
      const linked = state.devices.find((item) => item.id === device.id);
      if (!linked?.publicKey || options.computers.nameFor(linked.person) !== device.computer) return null;
      return linked.publicKey;
    },
    ...(options.nowSeconds ? { nowSeconds: options.nowSeconds } : {}),
  });
  const masterFor: Record<ServiceName, Buffer | null> = {
    drive: options.driveMasterKey,
    org: options.orgMasterKey,
    gateway: null,
    meetings: null,
  };
  return {
    verify: (input) => verifier.verify(input),
    returnPort: (state) => verifier.returnPort(state),
    resign: (service, claims, method, target) => {
      const master = masterFor[service];
      if (!master || claims.device.kind !== "desktop") return null;
      const key =
        service === "drive" ? deriveDesktopDriveKey(master, claims.device) : deriveDesktopOrgKey(master, claims.device);
      return signDeviceClaims({ key, claims, method, target });
    },
  };
}
