import { CaretRightIcon, XIcon } from "@phosphor-icons/react";
import { useCallback, useId, useState, type ReactNode } from "react";
import type { Task } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { formatRunTime, weekOrder, weekdayName } from "../../screens/tasks/schedule-text.ts";
import { deliveries, kinds, modelKey, useTaskForm, type TaskDraft } from "../../screens/tasks/task-form.ts";
import { useProjects } from "../../screens/work/projects/api.ts";
import { ChoiceSheet } from "../choice-sheet.tsx";
import { ModelPage, ProjectPage } from "../composer/add-pages.tsx";
import { PhoneRoom, RoomButton } from "../room.tsx";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { useUnsaved } from "../unsaved.tsx";
import { taskPath, tasksPath } from "./paths.ts";
import { TaskNotReady, useTaskHere } from "./task-screen.tsx";
import "../agent/agent.css";
import "../composer/phone-composer.css";
import "./tasks.css";

type Choosing = "day" | "model" | "project" | "delivery";
type Change = (patch: Partial<TaskDraft>) => void;

const monthDays = Array.from({ length: 31 }, (_, index) => ({ value: index + 1, label: String(index + 1) }));

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="ph-task-field">
      <label className="ph-page-group" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

function PickRow({
  type,
  label,
  value,
  shown,
  onChange,
}: {
  type: "date" | "time";
  label: string;
  value: string;
  shown: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="ph-item ph-item-slim ph-time">
      <span className="ph-grow ph-item-title ph-cut">{label}</span>
      <span className="ph-item-value num" aria-hidden="true">
        {shown}
      </span>
      <CaretRightIcon size={16} weight="bold" className="ph-faint" aria-hidden="true" />
      <input
        type={type}
        value={value}
        onClick={(event) => {
          feel("tap");
          try {
            event.currentTarget.showPicker();
          } catch {
            event.currentTarget.focus();
          }
        }}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value);
        }}
      />
    </label>
  );
}

export function shownDate(date: string, locale: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(day.getTime())) return date;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(day);
}

function Repeat({ draft, change }: { draft: TaskDraft; change: Change }) {
  const { t, locale } = useI18n();
  const repeatId = useId();
  const daysId = useId();
  return (
    <>
      <div className="ph-task-field">
        <p className="ph-page-group" id={repeatId}>
          {t("tasks.editor.repeat")}
        </p>
        <div className="ph-chips-all" role="radiogroup" aria-labelledby={repeatId}>
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={draft.kind === kind}
              className="ph-chip"
              onClick={() => {
                feel("pick");
                change({ kind });
              }}
            >
              {t(`tasks.editor.kind.${kind}` as MessageKey)}
            </button>
          ))}
        </div>
      </div>
      {draft.kind === "weekly" ? (
        <div className="ph-task-field">
          <p className="ph-page-group" id={daysId}>
            {t("tasks.editor.days")}
          </p>
          <div className="ph-task-days" role="group" aria-labelledby={daysId}>
            {weekOrder.map((day) => {
              const on = draft.days.includes(day);
              const name = weekdayName(day, locale, "long");
              return (
                <button
                  key={day}
                  type="button"
                  className="ph-chip"
                  aria-pressed={on}
                  aria-label={name}
                  onClick={() => {
                    feel("pick");
                    change({ days: on ? draft.days.filter((item) => item !== day) : [...draft.days, day] });
                  }}
                >
                  {name.charAt(0).toLocaleUpperCase(locale)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}

function Choices({
  choosing,
  draft,
  form,
  change,
  onClose,
}: {
  choosing: Choosing;
  draft: TaskDraft;
  form: ReturnType<typeof useTaskForm>;
  change: Change;
  onClose: () => void;
}) {
  const { t } = useI18n();
  if (choosing === "day")
    return (
      <ChoiceSheet
        title={t("tasks.editor.dayOfMonth")}
        options={monthDays}
        value={draft.day}
        onPick={(day) => change({ day })}
        onClose={onClose}
      />
    );
  if (choosing === "delivery")
    return (
      <ChoiceSheet
        title={t("tasks.editor.delivery")}
        options={deliveries.map((value) => ({ value, label: t(`tasks.editor.delivery.${value}` as MessageKey) }))}
        value={draft.delivery}
        onPick={(delivery) => change({ delivery })}
        onClose={onClose}
      />
    );
  if (choosing === "model")
    return (
      <Sheet title={t("tasks.editor.model")} onClose={onClose}>
        {(close) => (
          <ModelPage
            value={{ model: form.model, effort: null, compareWith: null }}
            comparing={false}
            onPick={({ model }) => {
              change({ modelKey: modelKey(model) });
              close();
            }}
          />
        )}
      </Sheet>
    );
  return (
    <Sheet title={t("tasks.editor.project")} onClose={onClose}>
      {(close) => (
        <ProjectPage
          current={draft.projectId || null}
          onPick={(project) => {
            change({ projectId: project?.id ?? "" });
            close();
          }}
        />
      )}
    </Sheet>
  );
}

function useModelName(form: ReturnType<typeof useTaskForm>): string {
  const { t } = useI18n();
  const models = useModels().data?.models ?? [];
  const { model } = form;
  if (!model || form.draft.modelKey === "auto") return t("tasks.editor.auto");
  return models.find((option) => modelKey(option) === form.draft.modelKey)?.label ?? model.modelId;
}

function useProjectName(projectId: string): string {
  const { t } = useI18n();
  const projects = useProjects().data ?? [];
  if (!projectId) return t("tasks.editor.noProject");
  return projects.find((project) => project.id === projectId)?.name ?? "";
}

function TaskForm({ task }: { task: Task | null }) {
  const { t, locale } = useI18n();
  const form = useTaskForm(task);
  const { draft, change, changed, inThePast, upcoming, ready, save, timeZone, errorText } = form;
  const parent = task ? taskPath(task.id) : tasksPath;
  const { leave, finish, question } = useUnsaved(changed, parent);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const nameId = useId();
  const promptId = useId();
  const stop = useCallback(() => setChoosing(null), []);
  const modelName = useModelName(form);
  const projectName = useProjectName(draft.projectId);
  const submit = () =>
    save.mutate(undefined, {
      onSuccess: () => {
        feel("done");
        finish();
      },
      onError: () => feel("wrong"),
    });
  return (
    <PhoneRoom
      top={
        <div className="ph-form-top">
          <RoomButton label={t("common.close")} onClick={leave}>
            <XIcon size={20} weight="bold" aria-hidden="true" />
          </RoomButton>
          <button
            type="submit"
            form="ph-task-form"
            className="ph-bt go"
            disabled={!ready || save.isPending || (task !== null && !changed)}
          >
            {task ? t("common.save") : t("tasks.editor.create")}
          </button>
        </div>
      }
    >
      <form
        id="ph-task-form"
        className="ph-task-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !save.isPending) submit();
        }}
      >
        <h1 className="sr-only">{t(task ? "tasks.editor.editTitle" : "tasks.editor.createTitle")}</h1>
        {errorText ? (
          <p className="ph-error" role="alert">
            {errorText}
          </p>
        ) : null}
        <Field label={t("tasks.editor.name")} htmlFor={nameId}>
          <input
            id={nameId}
            className="ph-field"
            maxLength={120}
            enterKeyHint="next"
            value={draft.title}
            placeholder={t("tasks.editor.namePlaceholder")}
            onChange={(event) => change({ title: event.target.value })}
          />
        </Field>
        <Field label={t("tasks.editor.prompt")} htmlFor={promptId}>
          <textarea
            id={promptId}
            className="ph-field ph-field-tall"
            rows={4}
            maxLength={20_000}
            value={draft.prompt}
            placeholder={t("tasks.editor.promptPlaceholder")}
            onChange={(event) => change({ prompt: event.target.value })}
          />
        </Field>
        <Repeat draft={draft} change={change} />
        <div className="ph-group ph-task-choices">
          {draft.kind === "once" ? (
            <PickRow
              type="date"
              label={t("tasks.editor.date")}
              value={draft.date}
              shown={shownDate(draft.date, locale)}
              onChange={(date) => change({ date })}
            />
          ) : null}
          {draft.kind === "monthly" ? (
            <OpenRow
              label={t("tasks.editor.dayOfMonth")}
              line={draft.day > 28 ? t("tasks.editor.dayOfMonthHelp") : null}
              value={draft.day}
              onOpen={() => setChoosing("day")}
            />
          ) : null}
          <PickRow
            type="time"
            label={t("tasks.editor.time")}
            value={draft.time}
            shown={draft.time}
            onChange={(time) => change({ time })}
          />
          <OpenRow label={t("tasks.editor.model")} value={modelName} onOpen={() => setChoosing("model")} />
          <OpenRow label={t("tasks.editor.project")} value={projectName} onOpen={() => setChoosing("project")} />
          <SwitchRow
            label={t("tasks.editor.webSearch")}
            on={draft.webSearch}
            onChange={() => change({ webSearch: !draft.webSearch })}
          />
          <OpenRow
            label={t("tasks.editor.delivery")}
            value={t(`phoneScreens.tasks.delivery.${draft.delivery}`)}
            onOpen={() => setChoosing("delivery")}
          />
        </div>
        <p className="ph-page-foot" aria-live="polite">
          {upcoming.length > 0
            ? t("tasks.editor.upcoming", {
                list: new Intl.ListFormat(locale, { style: "short", type: "conjunction" }).format(
                  upcoming.map((instant) => formatRunTime(new Date(instant).toISOString(), timeZone, locale)),
                ),
              })
            : inThePast
              ? t("tasks.editor.inThePast")
              : null}{" "}
          {t("tasks.timeZone", { zone: timeZone })}
        </p>
      </form>
      {choosing ? <Choices choosing={choosing} draft={draft} form={form} change={change} onClose={stop} /> : null}
      {question}
    </PhoneRoom>
  );
}

export function PhoneNewTaskScreen() {
  return <TaskForm task={null} />;
}

export function PhoneEditTaskScreen() {
  const { task, tasks } = useTaskHere();
  return task ? <TaskForm key={task.id} task={task} /> : <TaskNotReady tasks={tasks} />;
}
