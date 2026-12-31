import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const releaseManifestFile = "release.json";

const releaseTagPattern = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

export function releaseVersionFromTag(tag) {
  return releaseTagPattern.exec(tag)?.[1] ?? null;
}

export function releaseManifest(tag, files) {
  const version = releaseVersionFromTag(tag);
  if (!version) throw new Error(`The release tag ${tag} is not v<major>.<minor>.<patch>`);
  return {
    version,
    files: files
      .filter((file) => file.name !== releaseManifestFile)
      .map((file) => ({ name: file.name, size: file.size }))
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)),
  };
}

export function writeReleaseManifest(folder, tag) {
  const files = readdirSync(folder)
    .map((name) => ({ name, stats: statSync(join(folder, name)) }))
    .filter((entry) => entry.stats.isFile())
    .map((entry) => ({ name: entry.name, size: entry.stats.size }));
  const manifest = releaseManifest(tag, files);
  writeFileSync(join(folder, releaseManifestFile), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, tag] = process.argv.slice(2);
  if (!folder || !tag) {
    console.error("Usage: node release-manifest.mjs <release folder> <tag>");
    process.exit(1);
  }
  const manifest = writeReleaseManifest(folder, tag);
  console.log(`Wrote ${releaseManifestFile} for ${manifest.version} with ${manifest.files.length} files`);
}
