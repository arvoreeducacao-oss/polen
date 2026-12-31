export const brand = {
  name: "Pólen",
  shortName: "Pólen",
  slug: "polen",
  accent: "#F2B533",
  accentInk: "#3A2608",
  symbolLight: "#D99A10",
  symbolDark: "#F2B533",
  wordmarkLight: "#2B2410",
  wordmarkDark: "#F5EFE0",
  lightBackground: "#f4f4f2",
  darkBackground: "#121210",
  seal: "#1F1D18",
  sealInk: "#FEFEFC",
} as const;

export const rastroTrail = "M18 80C30 72 50 68 58 54C66 40 56 26 45 32C34 38 40 58 56 58C68 58 72 42 74 36";
export const rastroGrain = { cx: 78, cy: 23, r: 9 } as const;
export const rastroStroke = 9;
const sealCorner = 30;
const sealMarkScale = 0.733;

type Flower = { ring: number; petal: number; dot: number };

const symbolFlower: Flower = { ring: 19.5, petal: 10.8, dot: 4.6 };
const petalAngles = [90, 30, -30, -90, -150, 150];

const wordmarkPath =
  "M63 186V-527H197L211 -454H218Q245 -499 286.5 -519Q328 -539 379 -539Q446 -539 494.5 -509Q543 -479 569 -418Q595 -357 595 -263Q595 -170 569 -109Q543 -48 495 -18Q447 12 382 12Q350 12 322 5Q294 -2 271.5 -17Q249 -32 233 -54H227V186ZM328 -116Q365 -116 387.5 -131Q410 -146 420 -175Q430 -204 430 -246V-281Q430 -323 420 -352.5Q410 -382 387.5 -396.5Q365 -411 328 -411Q292 -411 269.5 -394.5Q247 -378 236.5 -347.5Q226 -317 226 -276V-252Q226 -222 231.5 -197Q237 -172 249.5 -154Q262 -136 281.5 -126Q301 -116 328 -116ZM880 12Q792 12 729.5 -18Q667 -48 633.5 -109.5Q600 -171 600 -264Q600 -357 633.5 -418Q667 -479 729.5 -509Q792 -539 880 -539Q969 -539 1031.5 -509Q1094 -479 1127.5 -418Q1161 -357 1161 -264Q1161 -171 1127.5 -109.5Q1094 -48 1031.5 -18Q969 12 880 12ZM880 -107Q921 -107 946.5 -123Q972 -139 983.5 -169.5Q995 -200 995 -245V-282Q995 -327 983.5 -358Q972 -389 946.5 -404.5Q921 -420 880 -420Q840 -420 814.5 -404.5Q789 -389 777.5 -358Q766 -327 766 -282V-245Q766 -200 777.5 -169.5Q789 -139 814.5 -123Q840 -107 880 -107ZM797 -592 884 -724H1052L1054 -721L918 -592ZM1190 0V-724H1354V0ZM1666 12Q1576 12 1513 -17.5Q1450 -47 1416.5 -108Q1383 -169 1383 -264Q1383 -357 1416 -418Q1449 -479 1511 -509Q1573 -539 1660 -539Q1746 -539 1805.5 -510Q1865 -481 1896 -421Q1927 -361 1927 -266V-231H1549Q1549 -189 1561 -160Q1573 -131 1598 -116Q1623 -101 1665 -101Q1690 -101 1709 -107Q1728 -113 1741 -124.5Q1754 -136 1761 -152Q1768 -168 1768 -188H1927Q1927 -140 1909.5 -102.5Q1892 -65 1858 -39.5Q1824 -14 1775.5 -1Q1727 12 1666 12ZM1550 -322H1760Q1760 -348 1753.5 -367.5Q1747 -387 1734.5 -400Q1722 -413 1704.5 -419.5Q1687 -426 1664 -426Q1628 -426 1604 -414Q1580 -402 1567 -379Q1554 -356 1550 -322ZM1957 0V-527H2092L2104 -452H2111Q2131 -479 2157 -499Q2183 -519 2216 -529Q2249 -539 2286 -539Q2343 -539 2382.5 -518Q2422 -497 2443 -455Q2464 -413 2464 -348V0H2300V-325Q2300 -347 2294.5 -362.5Q2289 -378 2279 -389Q2269 -400 2254 -405Q2239 -410 2220 -410Q2191 -410 2169 -396.5Q2147 -383 2134 -360.5Q2121 -338 2121 -308V0Z";
const wordmarkBox = { left: 63, top: -724, width: 2401, height: 910 };

function rounded(value: number, digits = 2): string {
  return String(Number(value.toFixed(digits)));
}

function flowerShapes(flower: Flower): string {
  const petals = petalAngles.map((degrees) => {
    const radians = (degrees * Math.PI) / 180;
    const cx = rounded(50 + flower.ring * Math.cos(radians));
    const cy = rounded(50 - flower.ring * Math.sin(radians));
    return `<circle cx="${cx}" cy="${cy}" r="${rounded(flower.petal)}"/>`;
  });
  return `${petals.join("")}<circle cx="50" cy="50" r="${rounded(flower.dot)}"/>`;
}

function flowerReach(flower: Flower): { width: number; height: number } {
  return {
    width: flower.ring * Math.cos(Math.PI / 6) + flower.petal,
    height: flower.ring + flower.petal,
  };
}

export function brandSymbolViewBox(): string {
  const reach = flowerReach(symbolFlower).height;
  return `${rounded(50 - reach)} ${rounded(50 - reach)} ${rounded(2 * reach)} ${rounded(2 * reach)}`;
}

export function brandMarkShapes(ink: string): string {
  return `<g fill="${ink}">${flowerShapes(symbolFlower)}</g>`;
}

export function rastroShapes(): string {
  return `<path d="${rastroTrail}" fill="none" stroke="${brand.sealInk}" stroke-width="${rastroStroke}" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${rastroGrain.cx}" cy="${rastroGrain.cy}" r="${rastroGrain.r}" fill="${brand.accent}"/>`;
}

function centered(scale: number, content: string): string {
  const offset = rounded((100 * (1 - scale)) / 2);
  return `<g transform="translate(${offset} ${offset}) scale(${rounded(scale, 4)})">${content}</g>`;
}

export function brandSealShapes(): string {
  return `<rect width="100" height="100" rx="${sealCorner}" fill="${brand.seal}"/>${centered(sealMarkScale, rastroShapes())}`;
}

export function brandMarkSvg(options: { className?: string; size?: number } = {}): string {
  const className = options.className ? ` class="${options.className}"` : "";
  const size = options.size ? ` width="${options.size}" height="${options.size}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg"${className}${size} viewBox="0 0 100 100" aria-hidden="true">${brandSealShapes()}</svg>`;
}

const tabBox = { left: 10, top: 4, side: 86 } as const;
const tabGrain = { cx: 79, cy: 20, r: 13 } as const;
const tabStroke = 11;

export function brandTabSvg(): string {
  const style = `path{stroke:${brand.seal}}@media (prefers-color-scheme:dark){path{stroke:${brand.sealInk}}}`;
  const trail = `<path d="${rastroTrail}" fill="none" stroke-width="${tabStroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const grain = `<circle cx="${tabGrain.cx}" cy="${tabGrain.cy}" r="${tabGrain.r}" fill="${brand.accent}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${tabBox.left} ${tabBox.top} ${tabBox.side} ${tabBox.side}"><style>${style}</style>${trail}${grain}</svg>`;
}

export type BrandTheme = "light" | "dark";

export function brandSymbolSvg(theme: BrandTheme): string {
  const ink = theme === "light" ? brand.symbolLight : brand.symbolDark;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">${brandMarkShapes(ink)}</svg>`;
}

export function brandLockupSvg(theme: BrandTheme): string {
  const ink = theme === "light" ? brand.symbolLight : brand.symbolDark;
  const text = theme === "light" ? brand.wordmarkLight : brand.wordmarkDark;
  const margin = 20;
  const symbolScale = 1.12;
  const reach = flowerReach(symbolFlower);
  const symbolCenter = margin + 50 * symbolScale;
  const flowerHeight = 2 * reach.height * symbolScale;
  const wordScale = (flowerHeight * 0.78) / wordmarkBox.height;
  const wordLeft = symbolCenter + reach.width * symbolScale + flowerHeight * 0.44;
  const wordMiddle = symbolCenter + flowerHeight * 0.047;
  const translateX = wordLeft - wordmarkBox.left * wordScale;
  const translateY = wordMiddle - (wordmarkBox.top + wordmarkBox.height / 2) * wordScale;
  const width = wordLeft + wordmarkBox.width * wordScale + margin;
  const height = 2 * margin + 100 * symbolScale;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${rounded(width)} ${height}" width="${Math.round(width)}" height="${height}">`,
    `<g transform="translate(${margin} ${margin}) scale(${symbolScale})">${brandMarkShapes(ink)}</g>`,
    `<path transform="translate(${rounded(translateX)} ${rounded(translateY)}) scale(${rounded(wordScale, 5)})" d="${wordmarkPath}" fill="${text}"/>`,
    `</svg>`,
  ].join("");
}

export const sealMaskableScale = 0.7;

const macIconScale = 824 / 1024;

export type BrandLook = "seal" | "sealMaskable" | "sealMac";

export function brandIconSvg(look: BrandLook, size: number): string {
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">`;
  if (look === "sealMac") return `${open}${centered(macIconScale, brandSealShapes())}</svg>`;
  if (look === "sealMaskable") {
    return `${open}<rect width="100" height="100" fill="${brand.seal}"/>${centered(sealMaskableScale, rastroShapes())}</svg>`;
  }
  return `${open}${brandSealShapes()}</svg>`;
}

export type BrandDrawing = { file: string; svg: string };

export function brandDrawings(): BrandDrawing[] {
  return [
    { file: "symbol-light.svg", svg: brandSymbolSvg("light") },
    { file: "symbol-dark.svg", svg: brandSymbolSvg("dark") },
    { file: "lockup-light.svg", svg: brandLockupSvg("light") },
    { file: "lockup-dark.svg", svg: brandLockupSvg("dark") },
    { file: "icon-512.svg", svg: brandIconSvg("seal", 512) },
    { file: "icon-32.svg", svg: brandIconSvg("seal", 32) },
  ];
}

export type BrandImage = {
  path: string;
  file: string;
  size: number;
  look: BrandLook;
};

export const brandImages: BrandImage[] = [
  { path: "/icons/icon-192.png", file: "icon-192.png", size: 192, look: "seal" },
  { path: "/icons/icon-512.png", file: "icon-512.png", size: 512, look: "seal" },
  { path: "/icons/icon-maskable-192.png", file: "icon-maskable-192.png", size: 192, look: "sealMaskable" },
  { path: "/icons/icon-maskable-512.png", file: "icon-maskable-512.png", size: 512, look: "sealMaskable" },
  { path: "/icons/apple-touch-icon.png", file: "apple-touch-icon.png", size: 180, look: "sealMaskable" },
  { path: "/icons/favicon-32.png", file: "favicon-32.png", size: 32, look: "seal" },
];

export const desktopIcons = {
  png: { file: "icon.png", size: 1024, look: "seal" },
  icns: { file: "icon.icns", look: "sealMac" },
  ico: { file: "icon.ico", look: "seal" },
} as const satisfies Record<string, { file: string; size?: number; look: BrandLook }>;

export const faviconPath = "/favicon.svg";
export const tabIconPath = "/icons/tab.svg";
export const webManifestPath = "/manifest.webmanifest";

function imageAt(path: string): BrandImage {
  const image = brandImages.find((candidate) => candidate.path === path);
  if (!image) throw new Error(`No brand image at ${path}`);
  return image;
}

export function webManifest(): Record<string, unknown> {
  const icon = (path: string, purpose: "any" | "maskable") => {
    const image = imageAt(path);
    return { src: image.path, sizes: `${image.size}x${image.size}`, type: "image/png", purpose };
  };
  return {
    name: brand.name,
    short_name: brand.shortName,
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: brand.darkBackground,
    theme_color: brand.darkBackground,
    icons: [
      icon("/icons/icon-192.png", "any"),
      icon("/icons/icon-512.png", "any"),
      icon("/icons/icon-maskable-192.png", "maskable"),
      icon("/icons/icon-maskable-512.png", "maskable"),
      { src: faviconPath, sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}

export function brandHeadTags(): string {
  return [
    `<title>${brand.name}</title>`,
    `<link rel="icon" href="${tabIconPath}" type="image/svg+xml" />`,
    `<link rel="icon" href="/icons/favicon-32.png" type="image/png" sizes="32x32" />`,
    `<link rel="manifest" href="${webManifestPath}" />`,
    `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" sizes="180x180" />`,
    `<meta name="application-name" content="${brand.name}" />`,
    `<meta name="mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-title" content="${brand.shortName}" />`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="default" />`,
    `<meta name="theme-color" data-theme="light" media="(prefers-color-scheme: light)" content="${brand.lightBackground}" />`,
    `<meta name="theme-color" data-theme="dark" media="(prefers-color-scheme: dark)" content="${brand.darkBackground}" />`,
  ].join("\n");
}
