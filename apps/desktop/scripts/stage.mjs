import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { stageArtifactRuntime } from "./artifact-runtime.mjs";
import { brand } from "../../../packages/shared/src/brand.ts";
import { stageBundledPython } from "./bundled-python.mjs";
import { releaseVersionFromTag } from "./release-manifest.mjs";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(desktop, "..", "..");
const stage = join(desktop, "stage");
const webDist = join(root, "apps", "web", "dist");
const require = createRequire(join(root, "apps", "engine", "package.json"));

if (!existsSync(join(webDist, "index.html"))) {
  console.error("Build the interface first: pnpm --filter @polen/web build");
  process.exit(1);
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

await build({
  entryPoints: [join(desktop, "src", "main.ts")],
  outfile: join(stage, "main.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["electron", "libsql", "node-pty", "playwright-core", "@arvoretech/canopy"],
  banner: {
    js: "import { createRequire as __polenCreateRequire } from 'node:module'; const require = __polenCreateRequire(import.meta.url);",
  },
  legalComments: "none",
  logLevel: "warning",
});

cpSync(webDist, join(stage, "web"), { recursive: true });
const python = await stageBundledPython(join(stage, "web", "pyodide"));
console.log(`Bundled Pyodide ${python.version} with ${python.packages} packages for data analysis`);

function packageVersion(name, from) {
  let folder = dirname(require.resolve(name, { paths: [from] }));
  while (folder !== dirname(folder)) {
    const candidate = join(folder, "package.json");
    if (existsSync(candidate)) {
      const manifest = JSON.parse(readFileSync(candidate, "utf8"));
      if (manifest.name === name) return manifest.version;
    }
    folder = dirname(folder);
  }
  throw new Error(`Could not find the version of ${name}`);
}

const libsqlVersion = packageVersion("libsql", dirname(require.resolve("@libsql/client")));
const nodePtyVersion = packageVersion("node-pty", join(root, "apps", "engine"));
const playwrightVersion = packageVersion("playwright-core", join(root, "apps", "engine"));
const canopyVersion = JSON.parse(
  readFileSync(require.resolve("@arvoretech/canopy/package.json", { paths: [join(root, "apps", "engine")] }), "utf8"),
).version;
const desktopPackage = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"));
const releaseTag = process.env.POLEN_RELEASE_TAG ?? "";
const tagVersion = releaseVersionFromTag(releaseTag);
if (releaseTag && !tagVersion) {
  console.error(`The release tag ${releaseTag} is not v<major>.<minor>.<patch>`);
  process.exit(1);
}
const version = tagVersion ?? desktopPackage.version;
writeFileSync(
  join(stage, "package.json"),
  JSON.stringify(
    {
      name: brand.slug,
      productName: brand.name,
      version,
      description: `${brand.name} for the desktop`,
      main: "main.mjs",
      type: "module",
      license: "Apache-2.0",
      homepage: "https://github.com/arvoreeducacao-oss/polen",
      author: { name: `${brand.name} contributors`, email: "noreply@github.com" },
      dependencies: {
        libsql: libsqlVersion,
        "node-pty": nodePtyVersion,
        "playwright-core": playwrightVersion,
        "@arvoretech/canopy": canopyVersion,
      },
    },
    null,
    2,
  ),
);
execFileSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock"], {
  cwd: stage,
  stdio: "inherit",
  shell: process.platform === "win32",
});
const runtime = stageArtifactRuntime(join(stage, "artifact-runtime"));
console.log(`Staged the artifact preview runtime: ${runtime.join(", ")}`);
const nodePty = join(stage, "node_modules", "node-pty");
for (const helper of [
  join(nodePty, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
  join(nodePty, "build", "Release", "spawn-helper"),
]) {
  if (existsSync(helper)) chmodSync(helper, 0o755);
}
console.log(
  `Staged ${brand.name} ${version} with libsql ${libsqlVersion}, node-pty ${nodePtyVersion}, playwright-core ${playwrightVersion} and canopy ${canopyVersion}`,
);
