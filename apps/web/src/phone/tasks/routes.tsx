import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { TasksScreen } from "../../screens/tasks/tasks-screen.tsx";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneEditTaskScreen, PhoneNewTaskScreen } from "./edit-task-screen.tsx";
import { taskViewPath } from "./paths.ts";
import { PhoneTaskScreen } from "./task-screen.tsx";
import { PhoneTasksScreen } from "./tasks-screen.tsx";

function OnPhone({ children }: { children: ReactNode }) {
  return usePhoneScreens() ? children : <Navigate to={taskViewPath("scheduled")} replace />;
}

export function TasksRoute() {
  return usePhoneScreens() ? <PhoneTasksScreen /> : <TasksScreen />;
}

export function NewTaskRoute() {
  return (
    <OnPhone>
      <PhoneNewTaskScreen />
    </OnPhone>
  );
}

export function TaskRoute() {
  return (
    <OnPhone>
      <PhoneTaskScreen />
    </OnPhone>
  );
}

export function EditTaskRoute() {
  return (
    <OnPhone>
      <PhoneEditTaskScreen />
    </OnPhone>
  );
}
