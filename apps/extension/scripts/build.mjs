import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const storePublicKey =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1fGC67uDpmU5htSuraqF8GlC0qqoMyZfkYyeEAMmx6xYh8u2R1mlZTw5lCbV7MuWSyAVsBCwn2vAs6VBLb5sI7pMstbyOnVzpjNpOurnLRHD/U/uo/3KYEdMzK5HbCj7T+UyQWn+uklZm8mApTo/n1RZp3zMXW2UWdNP3nGZlvDbhGfANkcWW8N+hA0V1Trjmz6qinwCngWWAj8zJ+zrXYLokalBnSkWqA7eU3FPOV5tsjNukv2wcDMpK5U4UhfEBOsCX/h0CTooRBV/JxvO+8hmsSiF945Oyf9MgZZwdDnku0Eip9T+BX19kF9gushTaD414tU6uXo5clbEUvuqtQIDAQAB";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "src");
const dist = path.join(root, "dist");
const notShipped = /(icon\.svg|\.DS_Store)$/;

export function version() {
  return JSON.parse(readFileSync(path.join(source, "manifest.json"), "utf8")).version;
}

export function writeUnpacked(out = path.join(dist, "polen-extension")) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(source, out, { recursive: true, filter: (file) => !notShipped.test(file) });
  const file = path.join(out, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ key: storePublicKey, ...manifest }, null, 2) + "\n");
  return out;
}

export function writeZip(out = path.join(dist, `polen-extension-${version()}.zip`)) {
  mkdirSync(dist, { recursive: true });
  rmSync(out, { force: true });
  execFileSync("zip", ["-r", "-X", "-q", out, ".", "-x", "icons/icon.svg", ".DS_Store", "*/.DS_Store"], {
    cwd: source,
  });
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv.includes("--unpacked") ? writeUnpacked() : writeZip();
  console.log(`wrote ${path.relative(process.cwd(), out)} (${version()})`);
}
