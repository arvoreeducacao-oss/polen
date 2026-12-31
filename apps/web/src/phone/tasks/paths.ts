import type { TaskView } from "../../screens/tasks/task-list-model.ts";

export const tasksPath = "/tasks";
export const newTaskPath = "/tasks/new";

export function taskPath(id: string): string {
  return `${tasksPath}/${encodeURIComponent(id)}`;
}

export function editTaskPath(id: string): string {
  return `${taskPath(id)}/edit`;
}

export function taskViewPath(view: TaskView): string {
  return view === "all" ? tasksPath : `${tasksPath}?view=${view}`;
}
