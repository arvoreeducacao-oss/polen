import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router";
import { BlankPage, LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import { ProjectsScreen } from "../../screens/work/projects/projects-screen.tsx";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneProjectDefaultsScreen } from "./defaults-screen.tsx";
import { PhoneProjectFilesScreen } from "./files-screen.tsx";
import { PhoneProjectInstructionsScreen } from "./instructions-screen.tsx";
import { projectPath } from "./paths.ts";
import { PhoneProjectScreen } from "./project-screen.tsx";
import { PhoneProjectsScreen } from "./projects-screen.tsx";

const ProjectScreen = lazyNamed(() => import("../../screens/work/projects/project-screen.tsx"), "ProjectScreen");

function OnPhone({ children }: { children: ReactNode }) {
  const { projectId = "" } = useParams();
  return usePhoneScreens() ? children : <Navigate to={projectPath(projectId)} replace />;
}

export function ProjectsRoute() {
  return usePhoneScreens() ? <PhoneProjectsScreen /> : <ProjectsScreen />;
}

export function ProjectRoute() {
  if (usePhoneScreens()) return <PhoneProjectScreen />;
  return (
    <LazyPage fallback={<BlankPage />}>
      <ProjectScreen />
    </LazyPage>
  );
}

export function ProjectInstructionsRoute() {
  return (
    <OnPhone>
      <PhoneProjectInstructionsScreen />
    </OnPhone>
  );
}

export function ProjectFilesRoute() {
  return (
    <OnPhone>
      <PhoneProjectFilesScreen />
    </OnPhone>
  );
}

export function ProjectDefaultsRoute() {
  return (
    <OnPhone>
      <PhoneProjectDefaultsScreen />
    </OnPhone>
  );
}
