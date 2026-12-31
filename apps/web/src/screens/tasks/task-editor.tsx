import { CircleNotchIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import type { Task } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { useTaskProjects } from "./api.ts";
import { formatRunTime, weekOrder, weekdayName } from "./schedule-text.ts";
import { autoKey, deliveries, kinds, modelKey, useTaskForm } from "./task-form.ts";

export function TaskEditor({ task, onClose }: { task: Task | null; onClose: () => void }) {
  const { t, locale } = useI18n();
  const { timeZone, draft, change, upcoming, inThePast, ready, save, errorText } = useTaskForm(task);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const models = useModels();
  const projects = useTaskProjects();
  const options = models.data?.models ?? [];
  const connections = models.data?.connections ?? [];

  useEffect(() => {
    dialog.current?.showModal();
    titleInput.current?.focus();
  }, []);

  const missingModel = draft.modelKey !== autoKey && !options.some((option) => modelKey(option) === draft.modelKey);

  return (
    <dialog ref={dialog} className="tasks-dialog" onClose={onClose} aria-labelledby="task-editor-title">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) save.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <div className="row" style={{ marginBottom: 16 }}>
          <h2 className="h2" id="task-editor-title">
            {task ? t("tasks.editor.editTitle") : t("tasks.editor.createTitle")}
          </h2>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={16} />
          </button>
        </div>

        <label className="lbl" htmlFor="task-title">
          {t("tasks.editor.name")}
        </label>
        <div className="field">
          <input
            ref={titleInput}
            id="task-title"
            maxLength={120}
            value={draft.title}
            placeholder={t("tasks.editor.namePlaceholder")}
            onChange={(event) => change({ title: event.target.value })}
          />
        </div>

        <label className="lbl tasks-gap" htmlFor="task-prompt">
          {t("tasks.editor.prompt")}
        </label>
        <textarea
          id="task-prompt"
          className="tasks-textarea"
          rows={4}
          maxLength={20_000}
          value={draft.prompt}
          placeholder={t("tasks.editor.promptPlaceholder")}
          onChange={(event) => change({ prompt: event.target.value })}
        />

        <span className="lbl tasks-gap" id="task-repeat">
          {t("tasks.editor.repeat")}
        </span>
        <div className="seg tasks-seg" role="radiogroup" aria-labelledby="task-repeat">
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={draft.kind === kind}
              className={draft.kind === kind ? "on" : ""}
              onClick={() => change({ kind })}
            >
              {t(`tasks.editor.kind.${kind}` as MessageKey)}
            </button>
          ))}
        </div>

        {draft.kind === "weekly" ? (
          <>
            <span className="lbl tasks-gap" id="task-days">
              {t("tasks.editor.days")}
            </span>
            <div className="tasks-days" role="group" aria-labelledby="task-days">
              {weekOrder.map((day) => {
                const on = draft.days.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    className={`chip${on ? " on" : ""}`}
                    aria-pressed={on}
                    aria-label={weekdayName(day, locale, "long")}
                    onClick={() =>
                      change({ days: on ? draft.days.filter((item) => item !== day) : [...draft.days, day] })
                    }
                  >
                    {weekdayName(day, locale, "short")}
                  </button>
                );
              })}
            </div>
          </>
        ) : null}

        <div className="tasks-when">
          {draft.kind === "once" ? (
            <div>
              <label className="lbl" htmlFor="task-date">
                {t("tasks.editor.date")}
              </label>
              <div className="field">
                <input
                  id="task-date"
                  type="date"
                  value={draft.date}
                  onChange={(event) => change({ date: event.target.value })}
                />
              </div>
            </div>
          ) : null}
          {draft.kind === "monthly" ? (
            <div>
              <label className="lbl" htmlFor="task-day">
                {t("tasks.editor.dayOfMonth")}
              </label>
              <div className="field">
                <input
                  id="task-day"
                  type="number"
                  min={1}
                  max={31}
                  value={draft.day}
                  aria-describedby="task-day-help"
                  onChange={(event) => change({ day: Number(event.target.value) })}
                />
              </div>
            </div>
          ) : null}
          <div>
            <label className="lbl" htmlFor="task-time">
              {t("tasks.editor.time")}
            </label>
            <div className="field">
              <input
                id="task-time"
                type="time"
                value={draft.time}
                onChange={(event) => change({ time: event.target.value })}
              />
            </div>
          </div>
        </div>
        {draft.kind === "monthly" ? (
          <p className="help" id="task-day-help">
            {t("tasks.editor.dayOfMonthHelp")}
          </p>
        ) : null}
        <p className="help" aria-live="polite">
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

        <div className="tasks-when">
          <div>
            <label className="lbl" htmlFor="task-model">
              {t("tasks.editor.model")}
            </label>
            <SelectMenu
              id="task-model"
              fill
              value={draft.modelKey}
              groups={[
                { options: [{ value: autoKey, label: t("tasks.editor.auto") }] },
                ...connections
                  .map((connection) => ({
                    label: connection.label,
                    options: options
                      .filter((option) => option.connectionId === connection.id)
                      .map((option) => ({ value: modelKey(option), label: option.label })),
                  }))
                  .filter((group) => group.options.length > 0),
                ...(missingModel && task?.model
                  ? [{ options: [{ value: draft.modelKey, label: task.model.modelId }] }]
                  : []),
              ]}
              onChange={(modelKeyValue) => change({ modelKey: modelKeyValue })}
            />
          </div>
          <div>
            <label className="lbl" htmlFor="task-project">
              {t("tasks.editor.project")}
            </label>
            <SelectMenu
              id="task-project"
              fill
              value={draft.projectId}
              groups={[
                {
                  options: [
                    { value: "", label: t("tasks.editor.noProject") },
                    ...(projects.data ?? []).map((project) => ({ value: project.id, label: project.name })),
                  ],
                },
              ]}
              onChange={(projectId) => change({ projectId })}
            />
          </div>
        </div>

        <span className="lbl tasks-gap" id="task-delivery">
          {t("tasks.editor.delivery")}
        </span>
        <div className="seg tasks-seg" role="radiogroup" aria-labelledby="task-delivery">
          {deliveries.map((delivery) => (
            <button
              key={delivery}
              type="button"
              role="radio"
              aria-checked={draft.delivery === delivery}
              className={draft.delivery === delivery ? "on" : ""}
              onClick={() => change({ delivery })}
            >
              {t(`tasks.editor.delivery.${delivery}` as MessageKey)}
            </button>
          ))}
        </div>

        <label className="row tasks-check">
          <input
            type="checkbox"
            checked={draft.webSearch}
            onChange={(event) => change({ webSearch: event.target.checked })}
          />
          {t("tasks.editor.webSearch")}
        </label>

        {errorText ? (
          <p className="help err" role="alert">
            {errorText}
          </p>
        ) : null}
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 18, gap: 8 }}>
          <button type="button" className="btn g" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {task ? t("common.save") : t("tasks.editor.create")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
