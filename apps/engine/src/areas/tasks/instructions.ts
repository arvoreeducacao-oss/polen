import type { Task } from "@polen/shared";

export function scheduledRunInstructions(task: Task): string {
  return [
    `This turn is a scheduled run of the task "${task.title}". The schedule started it, not the person typing now.`,
    "The person is probably not watching. Do the task from start to end and write the result so it reads well later.",
    "Do not ask questions you could answer yourself. When an action needs the person's approval, request it once and wait: the person is notified.",
  ].join(" ");
}
