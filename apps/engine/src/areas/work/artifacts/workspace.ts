import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { artifactFileName, type ArtifactSummary } from "@polen/shared";
import { brand } from "@polen/shared/brand";

export type WorkspaceFile = { path: string; content: string | Uint8Array };

function slug(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "artifact"
  );
}

export function workspaceFiles(
  artifact: Pick<ArtifactSummary, "title" | "kind" | "language">,
  content: string,
  image: Uint8Array | null,
): WorkspaceFile[] {
  const name = artifactFileName(artifact.title, artifact.kind, artifact.language);
  const readme = (body: string) => ({ path: "README.md", content: `# ${artifact.title}\n\n${body}\n` });
  switch (artifact.kind) {
    case "html":
      return [{ path: "index.html", content }, readme("Open index.html in a browser.")];
    case "react": {
      const extension = artifact.language === "tsx" ? "tsx" : "jsx";
      return [
        { path: `src/App.${extension}`, content },
        {
          path: `src/main.${extension}`,
          content: `import { StrictMode } from "react";\nimport { createRoot } from "react-dom/client";\nimport App from "./App";\n\ncreateRoot(document.getElementById("root")${extension === "tsx" ? "!" : ""}).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n);\n`,
        },
        {
          path: "index.html",
          content: `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${artifact.title.replace(/[<>&]/g, "")}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/src/main.${extension}"></script>\n  </body>\n</html>\n`,
        },
        {
          path: "package.json",
          content: `${JSON.stringify(
            {
              name: slug(artifact.title),
              private: true,
              type: "module",
              scripts: { dev: "vite", build: "vite build" },
              dependencies: { react: "^19.2.0", "react-dom": "^19.2.0" },
              devDependencies: { "@vitejs/plugin-react": "^5.0.0", vite: "^7.1.0" },
            },
            null,
            2,
          )}\n`,
        },
        {
          path: "vite.config.js",
          content: `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({ plugins: [react()] });\n`,
        },
        readme("Run `npm install`, then `npm run dev`."),
      ];
    }
    case "mermaid":
      return [{ path: name, content }, readme(`\`\`\`mermaid\n${content}\n\`\`\``)];
    case "image":
      return image ? [{ path: name, content: image }] : [];
    default:
      return [{ path: name, content }];
  }
}

export async function writeWorkspace(options: {
  root: string;
  artifactId: string;
  title: string;
  version: number;
  files: WorkspaceFile[];
}): Promise<{ folder: string; files: string[]; created: boolean }> {
  const folder = join(options.root, `${slug(options.title)}-${options.artifactId.slice(4, 12)}-v${options.version}`);
  if (existsSync(folder)) return { folder, files: await listFiles(folder), created: false };
  for (const file of options.files) {
    const target = join(folder, file.path);
    await mkdir(join(target, ".."), { recursive: true, mode: 0o700 });
    await writeFile(target, file.content, { mode: 0o600 });
  }
  return { folder, files: options.files.map((file) => file.path), created: true };
}

const run = promisify(execFile);

const gitIdentity = [
  "-c",
  `user.name=${brand.name}`,
  "-c",
  "user.email=polen@example.invalid",
  "-c",
  "commit.gpgsign=false",
  "-c",
  "core.hooksPath=/dev/null",
];

export async function ensureGitRepository(folder: string, message: string): Promise<boolean> {
  if (existsSync(join(folder, ".git"))) return true;
  const git = (args: string[]) =>
    run("git", [...gitIdentity, ...args], {
      cwd: folder,
      timeout: 15_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  try {
    await git(["init", "--quiet", "--initial-branch=main"]);
    await git(["add", "--all"]);
    await git(["commit", "--quiet", "--no-verify", "--message", message]);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(folder: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(join(folder, prefix), { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== ".git") found.push(...(await listFiles(folder, relative)));
    } else {
      found.push(relative);
    }
  }
  return found.sort();
}
