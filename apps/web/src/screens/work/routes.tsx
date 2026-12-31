import type { ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";
import { BlankPage, LazyPage, lazyNamed } from "../../lib/lazy-page.tsx";
import {
  ProjectDefaultsRoute,
  ProjectFilesRoute,
  ProjectInstructionsRoute,
  ProjectRoute,
  ProjectsRoute,
} from "../../phone/projects/routes.tsx";
import "./work.css";

const ImageScreen = lazyNamed(() => import("./images/image-screen.tsx"), "ImageScreen");
const ResearchScreen = lazyNamed(() => import("./research/research-screen.tsx"), "ResearchScreen");
const VoiceScreen = lazyNamed(() => import("./voice/voice-screen.tsx"), "VoiceScreen");

const page = (element: ReactNode) => <LazyPage fallback={<BlankPage />}>{element}</LazyPage>;

export const workRoutes: RouteObject[] = [
  { path: "artifacts", element: <Navigate to="/files" replace /> },
  { path: "projects", element: <ProjectsRoute /> },
  { path: "projects/:projectId", element: <ProjectRoute /> },
  { path: "projects/:projectId/instructions", element: <ProjectInstructionsRoute /> },
  { path: "projects/:projectId/files", element: <ProjectFilesRoute /> },
  { path: "projects/:projectId/defaults", element: <ProjectDefaultsRoute /> },
  { path: "research", element: page(<ResearchScreen />) },
  { path: "voice", element: page(<VoiceScreen />) },
  { path: "image", element: page(<ImageScreen />) },
];
