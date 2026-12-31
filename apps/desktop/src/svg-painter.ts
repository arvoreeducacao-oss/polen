import { BrowserWindow, type NativeImage } from "electron";

export const paintedCanvas = 1024;

function pageFor(svg: string): string {
  const style = `html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:${paintedCanvas}px;height:${paintedCanvas}px}`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${style}</style></head><body>${svg}</body></html>`;
}

export async function paintSvg(svg: string): Promise<NativeImage> {
  const window = new BrowserWindow({
    show: false,
    width: paintedCanvas,
    height: paintedCanvas,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: {
      offscreen: true,
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try {
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pageFor(svg))}`);
    const painted = new Promise<NativeImage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("paint_timeout")), 10_000);
      window.webContents.on("paint", (_event, _dirty, image) => {
        if (image.isEmpty()) return;
        clearTimeout(timer);
        resolve(image);
      });
    });
    window.webContents.invalidate();
    return await painted;
  } finally {
    window.destroy();
  }
}

export function pngAt(image: NativeImage, size: number): Buffer {
  return image.resize({ width: size, height: size, quality: "best" }).toPNG();
}
