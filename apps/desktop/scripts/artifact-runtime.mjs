import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export const artifactRuntimeFiles = {
  react: ["package.json", "cjs/react.production.js", "cjs/react-jsx-runtime.production.js"],
  "react-dom": ["package.json", "cjs/react-dom.production.js", "cjs/react-dom-client.production.js"],
  scheduler: ["package.json", "cjs/scheduler.production.js"],
  mermaid: ["package.json", "dist/mermaid.min.js"],
};

function packageFolder(name, from) {
  return dirname(createRequire(join(from, "noop.js")).resolve(`${name}/package.json`));
}

export function stageArtifactRuntime(folder) {
  const engine = join(root, "apps", "engine");
  const folders = {
    react: packageFolder("react", engine),
    "react-dom": packageFolder("react-dom", engine),
    mermaid: packageFolder("mermaid", engine),
  };
  folders.scheduler = packageFolder("scheduler", folders["react-dom"]);
  for (const [name, files] of Object.entries(artifactRuntimeFiles)) {
    for (const file of files) {
      const target = join(folder, name, file);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(folders[name], file), target);
    }
  }
  return Object.keys(artifactRuntimeFiles);
}
