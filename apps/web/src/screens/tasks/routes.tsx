import type { RouteObject } from "react-router";
import { EditTaskRoute, NewTaskRoute, TaskRoute, TasksRoute } from "../../phone/tasks/routes.tsx";
import "./tasks.css";

export const tasksRoutes: RouteObject[] = [
  { path: "tasks", element: <TasksRoute /> },
  { path: "tasks/new", element: <NewTaskRoute /> },
  { path: "tasks/:taskId", element: <TaskRoute /> },
  { path: "tasks/:taskId/edit", element: <EditTaskRoute /> },
];
