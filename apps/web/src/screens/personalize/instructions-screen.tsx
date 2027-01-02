import { CircleNotchIcon } from "@phosphor-icons/react";
import {
  ArrowsClockwiseIcon,
  CheckCircleIcon,
  PenNibIcon,
  SparkleIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  answerStyles,
  autoSelection,
  WritingStyleState,
  type AnswerStyle,
  type PersonalInstructions,
  type WritingStyle,
  type WritingStyleSourceId,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { HelpTip } from "../../components/help-tip.tsx";
import { ErrorState, LoadingNote, SkeletonText } from "../../components/states.tsx";
import { api, request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { ConnectorLogo } from "./connectors/connector-logo.tsx";
import { SettingsPage } from "./settings-layout.tsx";
import { InstructionsSkeleton } from "./settings-skeletons.tsx";

const instructionsKey = ["personal-instructions"] as const;
const writingStyleKey = ["writing-style"] as const;
const maxLength = 4000;

const styleLabels: Record<AnswerStyle, MessageKey> = {
  default: "instructions.styleDefault",
  concise: "instructions.styleConcise",
  detailed: "instructions.styleDetailed",
  formal: "instructions.styleFormal",
  casual: "instructions.styleCasual",
};

function InstructionsForm({ initial }: { initial: PersonalInstructions }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [about, setAbout] = useState(initial.about);
  const [instructions, setInstructions] = useState(initial.instructions);
  const [style, setStyle] = useState<AnswerStyle>(initial.style);
  const save = useMutation({
    mutationFn: (value: Partial<PersonalInstructions>) =>
      request<{ instructions: PersonalInstructions }>("/api/instructions", {
        method: "PUT",
        body: JSON.stringify(value),
      }),
    onSuccess: (result) => client.setQueryData(instructionsKey, result.instructions),
  });
  const dirty = about !== initial.about || instructions !== initial.instructions || style !== initial.style;

  return (
    <div className="narrow" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div>
        <label className="lbl" htmlFor="instructions-about">
          {t("instructions.aboutLabel")}
        </label>
        <textarea
          id="instructions-about"
          className="settings-textarea"
          style={{ minHeight: 110 }}
          maxLength={maxLength}
          placeholder={t("instructions.aboutPlaceholder")}
          value={about}
          onChange={(event) => setAbout(event.target.value)}
        />
      </div>
      <div>
        <div className="help-head">
          <label className="lbl" htmlFor="instructions-answer">
            {t("instructions.answerLabel")}
          </label>
          <HelpTip label={t("common.helpAbout", { topic: t("instructions.answerLabel") })}>
            <p>{t("instructions.answerHelp")}</p>
          </HelpTip>
        </div>
        <textarea
          id="instructions-answer"
          className="settings-textarea"
          style={{ minHeight: 140 }}
          maxLength={maxLength}
          placeholder={t("instructions.answerPlaceholder")}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </div>
      <div>
        <span className="lbl" id="instructions-style">
          {t("instructions.styleLabel")}
        </span>
        <div className="seg" role="radiogroup" aria-labelledby="instructions-style" style={{ flexWrap: "wrap" }}>
          {answerStyles.map((value) => (
            <button
              key={value}
              role="radio"
              aria-checked={style === value}
              className={style === value ? "on" : ""}
              onClick={() => setStyle(value)}
            >
              {t(styleLabels[value])}
            </button>
          ))}
        </div>
      </div>
      <div className="row" style={{ gap: 10 }}>
        <button
          className="btn p"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate({ about, instructions, style })}
        >
          {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("common.save")}
        </button>
        {save.isSuccess && !dirty ? (
          <span className="help" style={{ marginTop: 0 }}>
            <CheckCircleIcon size={14} className="accent" />
            {t("instructions.saved")}
          </span>
        ) : null}
        {save.isError ? (
          <span className="help err" role="alert" style={{ marginTop: 0 }}>
            <WarningCircleIcon size={14} />
            {t("prefs.saveFailed")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const writingStyleSourceNames: Record<WritingStyleSourceId, string> = {
  gmail: "Gmail",
  slack: "Slack",
  whatsapp: "WhatsApp",
};

function WritingStyleTraits({ style }: { style: WritingStyle }) {
  const { t, plural, locale } = useI18n();
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(style.createdAt));
  const emails = plural("writingStyle.emails", style.emails);
  const messages = plural("writingStyle.messages", style.messages);
  return (
    <>
      <ul className="ws-traits" data-el="writing-style-text">
        {style.traits.map((trait) => (
          <li key={trait.title}>
            {trait.title}
            {trait.detail ? `: ${trait.detail}` : ""}
          </li>
        ))}
      </ul>
      <div className="ws-made" data-el="writing-style-source">
        {style.sources.map((source) => (
          <ConnectorLogo key={source} name={writingStyleSourceNames[source]} catalogId={source} size={14} />
        ))}
        {t("writingStyle.madeFrom", { emails, messages, day })}
      </div>
    </>
  );
}

function WritingStyleSection() {
  const { t } = useI18n();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: writingStyleKey,
    queryFn: async () => WritingStyleState.parse(await request<unknown>("/api/writing-style")),
  });
  const start = useMutation({
    mutationFn: async () => {
      const model = { ...autoSelection };
      const { conversation } = await api.createConversation({ kind: "chat", model });
      await api.send(conversation.id, { text: t("writingStyle.createAsk"), attachmentIds: [], model });
      return conversation.id;
    },
    onSuccess: (conversationId) => window.location.assign(`/c/${conversationId}`),
  });
  const remove = useMutation({
    mutationFn: () => request<unknown>("/api/writing-style", { method: "DELETE" }),
    onSuccess: (result) => client.setQueryData(writingStyleKey, WritingStyleState.parse(result)),
  });
  const style = query.data?.style ?? null;

  return (
    <section className="ws-box" data-el="writing-style" aria-labelledby="writing-style-title">
      <div className="ws-head">
        <span className="ws-tile" aria-hidden="true">
          <PenNibIcon size={16} weight="fill" />
        </span>
        <div className="ws-head-text">
          <h2 className="ws-title" id="writing-style-title">
            {t("writingStyle.title")}
          </h2>
          <div className="ws-sub">{t("writingStyle.help")}</div>
        </div>
        {style ? (
          <button
            type="button"
            className="btn sm"
            disabled={start.isPending}
            onClick={() => start.mutate()}
            data-el="writing-style-redo"
          >
            {start.isPending ? (
              <CircleNotchIcon size={14} className="spin" />
            ) : (
              <ArrowsClockwiseIcon size={14} aria-hidden="true" />
            )}
            {t("writingStyle.redo")}
          </button>
        ) : null}
      </div>
      {query.isLoading ? (
        <div className="ws-traits ws-loading">
          <SkeletonText width="88%" />
          <SkeletonText width="72%" />
          <SkeletonText width="80%" />
          <LoadingNote />
        </div>
      ) : query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : style ? (
        <>
          <WritingStyleTraits style={style} />
          <div className="ws-foot">
            <button
              type="button"
              className="btn sm danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              data-el="writing-style-delete"
            >
              {t("writingStyle.delete")}
            </button>
          </div>
        </>
      ) : (
        <div className="ws-empty" data-el="writing-style-empty">
          <p>{t("writingStyle.empty")}</p>
          <button
            type="button"
            className="btn sm p"
            disabled={start.isPending}
            onClick={() => start.mutate()}
            data-el="writing-style-create"
          >
            {start.isPending ? (
              <CircleNotchIcon size={14} className="spin" />
            ) : (
              <SparkleIcon size={14} weight="bold" aria-hidden="true" />
            )}
            {t("writingStyle.create")}
          </button>
        </div>
      )}
      {start.isError || remove.isError ? (
        <p className="help err ws-error" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </p>
      ) : null}
    </section>
  );
}

export function InstructionsScreen() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: instructionsKey,
    queryFn: async () => (await request<{ instructions: PersonalInstructions }>("/api/instructions")).instructions,
  });
  return (
    <SettingsPage title={t("prefs.instructions")}>
      <p className="sub2" style={{ marginBottom: 16, maxWidth: 820 }}>
        {t("instructions.intro")}
      </p>
      {query.isLoading ? (
        <InstructionsSkeleton />
      ) : query.error || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <InstructionsForm initial={query.data} />
      )}
      <WritingStyleSection />
    </SettingsPage>
  );
}
