import { quickAskFloatingParam } from "@polen/shared";

export type QuickAskFrame = { width: number; height: number; cardOffset: number; floating: boolean };

export function quickAskFrame(platform: NodeJS.Platform): QuickAskFrame {
  if (platform === "linux") return { width: 640, height: 112, cardOffset: 0, floating: false };
  return { width: 760, height: 300, cardOffset: 40, floating: true };
}

export function quickAskUrl(input: { origin: string; shell: string; floating: boolean }): string {
  return `${input.origin}/quick?shell=${input.shell}${input.floating ? `&${quickAskFloatingParam}=1` : ""}`;
}
