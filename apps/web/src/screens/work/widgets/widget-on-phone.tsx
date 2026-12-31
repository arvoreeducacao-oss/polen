import { useCallback, useState } from "react";
import {
  companyHasFeature,
  maxPhoneWidgets,
  type MyPhoneWidgets,
  type PhoneWidget,
  type PhoneWidgetProblem,
  type WidgetPart,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../../lib/api.ts";
import { formatMessageTime, useI18n } from "../../../lib/i18n.tsx";
import { useCompanyMe } from "../../company/queries.ts";
import { usePhoneWidgets, usePutOnPhone, useTakeOffPhone } from "./api.ts";
import { askPhoneToAdd } from "./phone-app.ts";
import { AllowDialog, StepsDialog } from "./phone-dialog.tsx";

export type WidgetPlace = { conversationId: string; messageId: string };

const problems: Record<PhoneWidgetProblem, MessageKey> = {
  no_access: "widget.phone.noAccess",
  unavailable: "widget.phone.unavailable",
  changed: "widget.phone.changed",
};

export function PhoneState({
  widget,
  mine,
  source,
  app,
}: {
  widget: PhoneWidget;
  mine: MyPhoneWidgets;
  source: string;
  app: string;
}) {
  const { t, locale } = useI18n();
  const text = (() => {
    if (widget.state === "stopped" && widget.problem === "unavailable") return t("widget.phone.stopped", { source });
    if (widget.problem) return t(problems[widget.problem], { source });
    if (mine.phones?.length === 0) return t("widget.phone.waits", { app });
    if (!widget.readAt) return t("widget.phone.reading");
    return t("widget.phone.on", { time: formatMessageTime(locale, widget.readAt) });
  })();
  return (
    <span className="wg-phone-state" data-problem={widget.problem ? "true" : undefined} role="status">
      {text}
    </span>
  );
}

export function WidgetOnPhone({ part, place }: { part: WidgetPart; place: WidgetPlace }) {
  const company = useCompanyMe().data;
  const offered = part.forPhone === true && !!company && companyHasFeature(company, "phone-widgets");
  const mine = usePhoneWidgets(offered).data;
  if (!offered || !mine) return null;
  return <PhoneActions part={part} place={place} mine={mine} />;
}

function PhoneActions({ part, place, mine }: { part: WidgetPart; place: WidgetPlace; mine: MyPhoneWidgets }) {
  const { t } = useI18n();
  const put = usePutOnPhone();
  const takeOff = useTakeOffPhone();
  const [dialog, setDialog] = useState<"allow" | "steps" | null>(null);
  const close = useCallback(() => setDialog(null), []);

  const family = part.family ?? part.id;
  const source = part.source ?? part.title;
  const app = mine.app ?? t("widget.phone.companyApp");
  const kept = mine.widgets.find((widget) => widget.family === family);
  const failure = put.error ?? takeOff.error;
  const problem =
    failure instanceof ApiError && failure.code === "too_many_widgets"
      ? t("widget.phone.tooMany", { max: String(maxPhoneWidgets) })
      : failure
        ? t("widget.phone.failed")
        : null;

  const send = (after?: (widget: PhoneWidget) => void) =>
    put.mutate({ ...place, widgetId: part.id }, after ? { onSuccess: after } : undefined);

  const addToHome = async (widget: PhoneWidget) => {
    const adding = await askPhoneToAdd({ id: widget.id, title: part.title });
    setDialog(adding ? null : "steps");
  };

  const dialogs = (
    <>
      {dialog === "allow" ? (
        <AllowDialog
          source={source}
          busy={put.isPending}
          error={problem}
          onAllow={() => send(addToHome)}
          onClose={close}
        />
      ) : null}
      {dialog === "steps" ? (
        <StepsDialog title={part.title} app={app} phones={mine.phones ?? []} onClose={close} />
      ) : null}
    </>
  );

  if (!kept) {
    return (
      <div className="wg-phone">
        <button type="button" className="btn p wg-phone-put" onClick={() => setDialog("allow")}>
          {t("widget.phone.put")}
        </button>
        {dialogs}
      </div>
    );
  }

  const isThis = kept.revision === part.id;
  return (
    <div className="wg-phone">
      {isThis ? <PhoneState widget={kept} mine={mine} source={source} app={app} /> : null}
      <div className="wg-phone-actions">
        {isThis ? (
          <>
            {kept.state === "stopped" ? (
              <button type="button" className="btn sm" disabled={put.isPending} onClick={() => send()}>
                {t("widget.phone.again")}
              </button>
            ) : (
              <button type="button" className="btn sm" onClick={() => void addToHome(kept)}>
                {t("widget.phone.how")}
              </button>
            )}
            <button
              type="button"
              className="btn sm g"
              disabled={takeOff.isPending}
              onClick={() => takeOff.mutate(kept.id)}
            >
              {t("widget.phone.remove")}
            </button>
          </>
        ) : (
          <button type="button" className="btn p wg-phone-put" disabled={put.isPending} onClick={() => send()}>
            {t("widget.phone.use")}
          </button>
        )}
      </div>
      {problem && dialog === null ? (
        <p className="help err" role="alert">
          {problem}
        </p>
      ) : null}
      {dialogs}
    </div>
  );
}
