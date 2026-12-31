export const designPictureLargestWidth = 1920;

export const designPictureWidths = [320, 960, designPictureLargestWidth] as const;

export type DesignPictureWidth = (typeof designPictureWidths)[number];

export function isDesignPictureWidth(value: number): value is DesignPictureWidth {
  return (designPictureWidths as readonly number[]).includes(value);
}

export function designPictureSize(
  frame: { width: number; height: number },
  tier: number,
): { width: number; height: number } {
  const width = Math.max(1, Math.round(Math.min(frame.width * 2, tier)));
  return { width, height: Math.max(1, Math.round((frame.height * width) / frame.width)) };
}

export function designPictureSource(css: string, html: string): string {
  return `${css}\u0000${html}`;
}

export const designPictureContentPattern = /^[a-f0-9]{64}$/;

export const designPictureFramePattern = /^\d{1,5}x\d{1,5}$/;

export function designPictureFrame(frame: { width: number; height: number }): string {
  return `${frame.width}x${frame.height}`;
}
