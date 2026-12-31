import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const runtimeFiles = ["pyodide.js", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const analysisPackages = ["numpy", "pandas", "matplotlib"];

export function packagesToBundle(lock, wanted = analysisPackages) {
  const found = new Set();
  const pending = [...wanted];
  while (pending.length > 0) {
    const name = pending.pop();
    if (found.has(name)) continue;
    const entry = lock.packages[name];
    if (!entry) throw new Error(`Pyodide has no package named ${name}`);
    if (!/^[\w.+-]+\.whl$/.test(entry.file_name)) throw new Error(`Unexpected file name for ${name}`);
    found.add(name);
    pending.push(...entry.depends);
  }
  return [...found]
    .sort()
    .map((name) => ({ fileName: lock.packages[name].file_name, sha256: lock.packages[name].sha256 }));
}

export async function stageBundledPython(target) {
  const require = createRequire(join(root, "apps", "web", "package.json"));
  const pyodideRoot = dirname(require.resolve("pyodide/package.json"));
  const version = JSON.parse(readFileSync(join(pyodideRoot, "package.json"), "utf8")).version;
  mkdirSync(target, { recursive: true });
  for (const file of runtimeFiles) cpSync(join(pyodideRoot, file), join(target, file));
  const lock = JSON.parse(readFileSync(join(pyodideRoot, "pyodide-lock.json"), "utf8"));
  const packages = packagesToBundle(lock);
  for (const { fileName, sha256 } of packages) {
    const response = await fetch(`https://cdn.jsdelivr.net/pyodide/v${version}/full/${fileName}`);
    if (!response.ok) throw new Error(`Could not download ${fileName}: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
      throw new Error(`${fileName} does not match the Pyodide lock file`);
    }
    writeFileSync(join(target, fileName), bytes);
  }
  return { version, packages: packages.length };
}
