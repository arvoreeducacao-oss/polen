import { createContext, useContext } from "react";

export type VersionFrame = { frameId: string; version: number; old: boolean };

export const VersionFrameContext = createContext<VersionFrame | null>(null);

export function useVersionFrame(): VersionFrame | null {
  return useContext(VersionFrameContext);
}

export const SelectedFrameContext = createContext<((frameId: string | null) => void) | null>(null);

export function useSelectedFrameReport(): ((frameId: string | null) => void) | null {
  return useContext(SelectedFrameContext);
}

export type FrameLinks = { urlOf: (frameId: string) => string; opened: string | null };

export const FrameLinksContext = createContext<FrameLinks | null>(null);

export function useFrameLinks(): FrameLinks | null {
  return useContext(FrameLinksContext);
}
