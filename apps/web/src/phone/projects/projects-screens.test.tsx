import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import type { Project, ProjectSummary } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { projectKeys, type ProjectDetail } from "../../screens/work/projects/api.ts";
import { scopeKeys } from "../../screens/work/projects/project-scope.tsx";
import { PhoneProjectDefaultsScreen } from "./defaults-screen.tsx";
import { PhoneProjectFilesScreen } from "./files-screen.tsx";
import { PhoneProjectInstructionsScreen } from "./instructions-screen.tsx";
import { projectDefaultsPath, projectFilesPath, projectInstructionsPath, projectPath, projectsPath } from "./paths.ts";
import { PhoneProjectScreen } from "./project-screen.tsx";
import { PhoneProjectsScreen } from "./projects-screen.tsx";

const at = "2026-03-02T08:30:00.000Z";

const fair: Project = {
  id: "project_fair",
  name: "Spring fair",
  description: "What the team prepares for the fair",
  instructions: "## Tone\nShort sentences",
  model: { connectionId: "plan", modelId: "model-large" },
  fallback: null,
  pinned: true,
  createdAt: at,
  updatedAt: at,
};

const listed: ProjectSummary[] = [
  { ...fair, chatCount: 2, fileCount: 1, lastActivityAt: at },
  { ...fair, id: "project_trips", name: "Team trips", pinned: false, chatCount: 0, fileCount: 0, lastActivityAt: at },
];

const detail: ProjectDetail = {
  project: fair,
  files: [
    {
      fileId: "file_plan",
      name: "floor-plan.pdf",
      mime: "application/pdf",
      size: 2_000,
      tokens: 400,
      pages: 3,
      status: "ready",
      addedAt: at,
    },
    {
      fileId: "file_photo",
      name: "booth.heic",
      mime: "image/heic",
      size: 9_000,
      tokens: 0,
      pages: null,
      status: "unreadable",
      addedAt: at,
    },
  ],
  chats: [
    {
      id: "chat_budget",
      title: "Budget of the fair",
      kind: "chat",
      incognito: false,
      snippet: "The difference is in the freight",
      pinned: false,
      updatedAt: at,
    },
  ],
  context: { tokens: 400, windowTokens: 10_000, inPrompt: true },
};

function render(path: string, change: Partial<ProjectDetail> = {}, projects = listed): string {
  const client = new QueryClient();
  client.setQueryData(projectKeys.list, projects);
  client.setQueryData(projectKeys.detail(fair.id), { ...detail, ...change });
  client.setQueryData(scopeKeys.memory(fair.id), { scope: "project" });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Routes>
            <Route path="projects" element={<PhoneProjectsScreen />} />
            <Route path="projects/:projectId" element={<PhoneProjectScreen />} />
            <Route path="projects/:projectId/instructions" element={<PhoneProjectInstructionsScreen />} />
            <Route path="projects/:projectId/files" element={<PhoneProjectFilesScreen />} />
            <Route path="projects/:projectId/defaults" element={<PhoneProjectDefaultsScreen />} />
          </Routes>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the projects on the phone", () => {
  it("lists each project with what it holds, and marks the pinned one", () => {
    const html = render(projectsPath);
    expect(html).toContain(`href="${projectPath(fair.id)}"`);
    expect(html).toContain("2 chats, 1 file");
    expect(html).toContain("No chats");
    expect(html.match(/aria-label="Project pinned"/g)).toHaveLength(1);
  });

  it("offers a new project when there is none", () => {
    const html = render(projectsPath, {}, []);
    expect(html).toContain("No projects yet");
    expect(html).toMatch(/aria-label="Search projects"[^>]*disabled=""/);
  });

  it("opens a project with its parts, its chats and what each chat said last", () => {
    const html = render(projectPath(fair.id));
    expect(html).toContain("What the team prepares for the fair");
    expect(html).toContain(`href="${projectInstructionsPath(fair.id)}"`);
    expect(html).toContain(">Tone<");
    expect(html).toContain(`href="${projectFilesPath(fair.id)}"`);
    expect(html).toContain(`href="${projectDefaultsPath(fair.id)}"`);
    expect(html).toContain("model-large");
    expect(html).toContain('href="/c/chat_budget"');
    expect(html).toContain("The difference is in the freight");
  });

  it("says where to write when the project has no chats", () => {
    expect(render(projectPath(fair.id), { chats: [] })).toContain("Write below to start the first one.");
  });

  it("does not save the instructions before they change", () => {
    const html = render(projectInstructionsPath(fair.id));
    expect(html).toContain("Short sentences");
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Save/);
  });

  it("lists the files, how much of the context they take and the one it could not read", () => {
    const html = render(projectFilesPath(fair.id));
    expect(html).toContain("2 files, 4% of context");
    expect(html).toContain("3 pages");
    expect(html).toContain("ph-project-unread");
    expect(html).toContain('aria-label="Remove floor-plan.pdf"');
  });

  it("offers to add files when there are none", () => {
    expect(render(projectFilesPath(fair.id), { files: [] })).toContain("Add files");
  });

  it("shows what new chats of the project use", () => {
    const html = render(projectDefaultsPath(fair.id));
    expect(html).toContain("model-large");
    expect(html).toContain("Your fallback order");
    expect(html).toMatch(/role="switch" aria-checked="true"/);
  });
});
