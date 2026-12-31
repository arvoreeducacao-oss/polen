import type { AppGlyph, AppIcon } from "./apps.ts";

const glyphPaths: Record<AppGlyph, string> = {
  "app-window":
    "M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,160H40V56H216V200ZM80,84A12,12,0,1,1,68,72,12,12,0,0,1,80,84Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,120,84Z",
  "list-checks":
    "M224,128a8,8,0,0,1-8,8H128a8,8,0,0,1,0-16h88A8,8,0,0,1,224,128ZM128,72h88a8,8,0,0,0,0-16H128a8,8,0,0,0,0,16Zm88,112H128a8,8,0,0,0,0,16h88a8,8,0,0,0,0-16ZM82.34,42.34,56,68.69,45.66,58.34A8,8,0,0,0,34.34,69.66l16,16a8,8,0,0,0,11.32,0l32-32A8,8,0,0,0,82.34,42.34Zm0,64L56,132.69,45.66,122.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Zm0,64L56,196.69,45.66,186.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Z",
  calculator:
    "M80,120h96a8,8,0,0,0,8-8V64a8,8,0,0,0-8-8H80a8,8,0,0,0-8,8v48A8,8,0,0,0,80,120Zm8-48h80v32H88ZM200,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V40A16,16,0,0,0,200,24Zm0,192H56V40H200ZM100,148a12,12,0,1,1-12-12A12,12,0,0,1,100,148Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,140,148Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,180,148Zm-80,40a12,12,0,1,1-12-12A12,12,0,0,1,100,188Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,140,188Zm40,0a12,12,0,1,1-12-12A12,12,0,0,1,180,188Z",
  timer:
    "M128,40a96,96,0,1,0,96,96A96.11,96.11,0,0,0,128,40Zm0,176a80,80,0,1,1,80-80A80.09,80.09,0,0,1,128,216ZM173.66,90.34a8,8,0,0,1,0,11.32l-40,40a8,8,0,0,1-11.32-11.32l40-40A8,8,0,0,1,173.66,90.34ZM96,16a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,16Z",
  "chart-bar":
    "M224,200h-8V40a8,8,0,0,0-8-8H152a8,8,0,0,0-8,8V80H96a8,8,0,0,0-8,8v40H48a8,8,0,0,0-8,8v64H32a8,8,0,0,0,0,16H224a8,8,0,0,0,0-16ZM160,48h40V200H160ZM104,96h40V200H104ZM56,144H88v56H56Z",
  calendar:
    "M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Zm-96-88v64a8,8,0,0,1-16,0V132.94l-4.42,2.22a8,8,0,0,1-7.16-14.32l16-8A8,8,0,0,1,112,120Zm59.16,30.45L152,176h16a8,8,0,0,1,0,16H136a8,8,0,0,1-6.4-12.8l28.78-38.37A8,8,0,1,0,145.07,132a8,8,0,1,1-13.85-8A24,24,0,0,1,176,136,23.76,23.76,0,0,1,171.16,150.45Z",
  bell: "M221.8,175.94C216.25,166.38,208,139.33,208,104a80,80,0,1,0-160,0c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.81a40,40,0,0,0,78.38,0H208a16,16,0,0,0,13.8-24.06ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a64,64,0,1,1,128,0c0,36.05,8.28,66.73,16,80Z",
  kanban:
    "M216,48H40a8,8,0,0,0-8,8V208a16,16,0,0,0,16,16H88a16,16,0,0,0,16-16V160h48v16a16,16,0,0,0,16,16h40a16,16,0,0,0,16-16V56A8,8,0,0,0,216,48ZM88,208H48V128H88Zm0-96H48V64H88Zm64,32H104V64h48Zm56,32H168V128h40Zm0-64H168V64h40Z",
};

const hexColor = /^#[0-9A-Fa-f]{6}$/;
const fallbackInk = "#000000";
const fallbackTileColor = "#5B6660";

function hex(value: string, fallback: string): string {
  return hexColor.test(value) ? value : fallback;
}

export function appGlyphSvg(glyph: AppGlyph, ink: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="${hex(ink, fallbackInk)}" d="${glyphPaths[glyph]}"/></svg>`;
}

const iconCanvas = 1024;
const tileCornerShare = 0.25;
const glyphShare = 0.52;
const lightAngle = 160;
const lightOpacity = 0.16;

export type AppIconLook = "mac" | "tile";
const tileSizes: Record<AppIconLook, number> = { mac: 824, tile: 1024 };

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function lightLine(): { x1: number; y1: number; x2: number; y2: number } {
  const radians = (lightAngle * Math.PI) / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const half = (Math.abs(dx) + Math.abs(dy)) / 2;
  return {
    x1: round(0.5 - dx * half),
    y1: round(0.5 - dy * half),
    x2: round(0.5 + dx * half),
    y2: round(0.5 + dy * half),
  };
}

export function appIconSvg(icon: AppIcon, look: AppIconLook, ink = "#FFFFFF"): string {
  const tileSize = tileSizes[look];
  const glyphSize = Math.round(tileSize * glyphShare);
  const tileOffset = (iconCanvas - tileSize) / 2;
  const glyphOffset = (iconCanvas - glyphSize) / 2;
  const corner = Math.round(tileSize * tileCornerShare);
  const tile = `x="${tileOffset}" y="${tileOffset}" width="${tileSize}" height="${tileSize}" rx="${corner}"`;
  const line = lightLine();
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${iconCanvas} ${iconCanvas}">`,
    `<defs><linearGradient id="light" x1="${line.x1}" y1="${line.y1}" x2="${line.x2}" y2="${line.y2}">`,
    `<stop offset="0" stop-color="#FFFFFF" stop-opacity="${lightOpacity}"/>`,
    `<stop offset="1" stop-color="#000000" stop-opacity="${lightOpacity}"/>`,
    `</linearGradient></defs>`,
    `<rect ${tile} fill="${hex(icon.color, fallbackTileColor)}"/>`,
    `<rect ${tile} fill="url(#light)"/>`,
    `<path transform="translate(${glyphOffset} ${glyphOffset}) scale(${glyphSize / 256})" fill="${hex(ink, "#FFFFFF")}" d="${glyphPaths[icon.glyph]}"/>`,
    `</svg>`,
  ].join("");
}
