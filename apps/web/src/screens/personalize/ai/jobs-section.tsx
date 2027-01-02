import { WarningCircleIcon } from "../../../components/icons.tsx";
import { aiJobs, type AiJob, type AiJobs, type Connection, type ModelOption } from "@polen/shared";
import { ProviderLogo } from "../../../components/brand.tsx";
import { HelpTip } from "../../../components/help-tip.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { useSaveAiJob } from "../api.ts";
import { SelectMenu } from "../../../components/select-menu.tsx";
import { jobLabels, jobModel } from "./job-choice.ts";

const automatic = "auto";
const unavailable = "unavailable";

function optionValue(model: { connectionId: string; modelId: string }): string {
  return JSON.stringify([model.connectionId, model.modelId]);
}

function JobRow({
  job,
  jobs,
  models,
  connections,
}: {
  job: AiJob;
  jobs: AiJobs;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t } = useI18n();
  const save = useSaveAiJob();
  const model = jobModel(jobs, job, models);
  const missing = model === "missing";

  return (
    <div className="job-row">
      <label className="job-label" htmlFor={`job-${job}`}>
        {t(jobLabels[job])}
      </label>
      <SelectMenu
        id={`job-${job}`}
        className="job-picker"
        value={typeof model === "object" ? optionValue(model) : missing ? unavailable : automatic}
        disabled={save.isPending}
        groups={[
          {
            options: [
              ...(missing
                ? [
                    {
                      value: unavailable,
                      label: t("usage.jobMissing"),
                      icon: <WarningCircleIcon size={14} style={{ color: "var(--warn-ink)" }} />,
                      disabled: true,
                    },
                  ]
                : []),
              { value: automatic, label: t("usage.jobAutomatic") },
            ],
          },
          ...connections
            .map((item) => ({
              label: item.label,
              options: models
                .filter((model) => model.connectionId === item.id)
                .map((model) => ({
                  value: optionValue(model),
                  label: model.label,
                  icon: <ProviderLogo provider={item.provider} />,
                })),
            }))
            .filter((group) => group.options.length > 0),
        ]}
        onChange={(value) => {
          if (value === automatic) {
            save.mutate({ job, model: null });
            return;
          }
          const [connectionId, modelId] = JSON.parse(value) as [string, string];
          save.mutate({ job, model: { connectionId, modelId } });
        }}
      />
      {save.isError ? <WarningCircleIcon size={14} className="faint" aria-label={t("prefs.saveFailed")} /> : null}
    </div>
  );
}

export function JobsSection({
  jobs,
  models,
  connections,
}: {
  jobs: AiJobs;
  models: ModelOption[];
  connections: Connection[];
}) {
  const { t } = useI18n();
  return (
    <section>
      <div className="help-head" style={{ margin: "22px 0 4px" }}>
        <h2 className="h2">{t("usage.jobsTitle")}</h2>
        <HelpTip label={t("common.helpAbout", { topic: t("usage.jobsTitle") })}>
          <p>{t("usage.jobsHelp")}</p>
        </HelpTip>
      </div>
      {aiJobs.map((job) => (
        <JobRow key={job} job={job} jobs={jobs} models={models} connections={connections} />
      ))}
    </section>
  );
}
