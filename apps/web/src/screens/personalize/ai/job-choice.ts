import type { AiJob, AiJobs, ModelOption } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

export const jobLabels: Record<AiJob, MessageKey> = {
  chat: "usage.jobChat",
  code: "usage.jobCode",
  research: "usage.jobResearch",
  voice: "usage.jobVoice",
  background: "usage.jobBackground",
  titles: "usage.jobTitles",
};

export function jobModel(jobs: AiJobs, job: AiJob, models: ModelOption[]): ModelOption | "automatic" | "missing" {
  const selection = jobs[job];
  if (!selection) return "automatic";
  return (
    models.find((model) => model.connectionId === selection.connectionId && model.modelId === selection.modelId) ??
    "missing"
  );
}
