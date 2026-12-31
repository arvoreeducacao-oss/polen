export type PixelCopy = [
  sourceX: number,
  sourceY: number,
  sourceWidth: number,
  sourceHeight: number,
  x: number,
  y: number,
  width: number,
  height: number,
];

export function wholePixelCopy(copy: PixelCopy, pixelRatio: number): PixelCopy {
  const [sourceX, sourceY, , , x, y, width, height] = copy;
  const pixel = (value: number) => Math.round(value * pixelRatio);
  const wide = (pixel(x + width) - pixel(x)) / pixelRatio;
  const high = (pixel(y + height) - pixel(y)) / pixelRatio;
  return [
    pixel(sourceX) / pixelRatio,
    pixel(sourceY) / pixelRatio,
    wide,
    high,
    pixel(x) / pixelRatio,
    pixel(y) / pixelRatio,
    wide,
    high,
  ];
}

export function isWholePixels(value: number): boolean {
  return Math.abs(value - Math.round(value)) < 1e-3;
}
