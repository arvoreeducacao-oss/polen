import { designFrameLinks, type DesignDevice, type DesignFrame } from "@polen/shared";

const deviceOrder: readonly DesignDevice[] = ["desktop", "tablet", "phone", "custom"];

export type DeviceCount = { device: DesignDevice; count: number };

export function deviceCounts(frames: readonly Pick<DesignFrame, "device">[]): DeviceCount[] {
  return deviceOrder
    .map((device) => ({ device, count: frames.filter((frame) => frame.device === device).length }))
    .filter((entry) => entry.count > 0);
}

export function activeDeviceFilter(filter: DesignDevice | null, counts: readonly DeviceCount[]): DesignDevice | null {
  if (counts.length < 2) return null;
  return counts.some((entry) => entry.device === filter) ? filter : null;
}

export function framesOnDevice<Frame extends Pick<DesignFrame, "device">>(
  frames: readonly Frame[],
  filter: DesignDevice | null,
): Frame[] {
  return filter ? frames.filter((frame) => frame.device === filter) : [...frames];
}

export type FlowLink = { from: string; to: string };

export function flowLinks(frames: readonly Pick<DesignFrame, "id" | "html">[]): FlowLink[] {
  const ids = new Set(frames.map((frame) => frame.id));
  const links: FlowLink[] = [];
  for (const frame of frames) {
    for (const target of designFrameLinks(frame.html)) {
      if (target !== frame.id && ids.has(target)) links.push({ from: frame.id, to: target });
    }
  }
  return links;
}
