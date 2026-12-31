import { useCallback, useState } from "react";
import { aiJobs, modelDisplayName, type AiJob, type AiJobs, type ModelOption } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { jobLabels, jobModel } from "../../screens/personalize/ai/job-choice.ts";
import { useSaveAiJob } from "../../screens/personalize/api.ts";
import { ModelSheet } from "../model-sheet.tsx";
import { OpenRow } from "../rows.tsx";
import { feel } from "../touch.ts";
import { SettingsPart } from "./settings-part.tsx";

function JobRow({ job, jobs, models }: { job: AiJob; jobs: AiJobs; models: ModelOption[] }) {
  const { t } = useI18n();
  const save = useSaveAiJob();
  const [choosing, setChoosing] = useState(false);
  const stop = useCallback(() => setChoosing(false), []);
  const model = jobModel(save.isPending ? { ...jobs, [job]: save.variables.model } : jobs, job, models);
  const label = t(jobLabels[job]);
  return (
    <>
      <OpenRow
        label={label}
        line={save.isError ? t("prefs.saveFailed") : model === "missing" ? t("usage.jobMissing") : null}
        value={
          typeof model === "object"
            ? modelDisplayName(model.label, model.modelId)
            : model === "automatic"
              ? t("usage.jobAutomatic")
              : null
        }
        onOpen={() => setChoosing(true)}
      />
      {choosing ? (
        <ModelSheet
          title={label}
          none={t("usage.jobAutomatic")}
          value={jobs[job]}
          onPick={(next) => save.mutate({ job, model: next }, { onError: () => feel("wrong") })}
          onClose={stop}
        />
      ) : null}
    </>
  );
}

export function JobsPart({ jobs, models }: { jobs: AiJobs; models: ModelOption[] }) {
  const { t } = useI18n();
  return (
    <SettingsPart title={t("usage.jobsTitle")} help={t("usage.jobsHelp")}>
      <div className="ph-group ph-whole-names">
        {aiJobs.map((job) => (
          <JobRow key={job} job={job} jobs={jobs} models={models} />
        ))}
      </div>
    </SettingsPart>
  );
}
