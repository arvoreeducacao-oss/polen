import { PlugsConnectedIcon } from "@phosphor-icons/react";
import { ResearchIcon } from "../../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { Composer, type ComposerSubmit } from "../../../components/composer.tsx";
import { type PickerValue } from "../../../components/model-picker.tsx";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { api } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { HeadedOnPhone, PlainScreen } from "../../../phone/plain-screen.tsx";
import { keys, useModels } from "../../../lib/queries.ts";

const searchingProviders = new Set(["anthropic", "claude_code"]);
const examples: MessageKey[] = ["work.research.example1", "work.research.example2", "work.research.example3"];

export function ResearchScreen() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const models = useModels();
  const [picker, setPicker] = useState<PickerValue>({ model: null, effort: null, compareWith: null });
  const [draft, setDraft] = useState<{ text: string; key: number }>({ text: "", key: 0 });

  const searching = useMemo(
    () => (models.data?.models ?? []).filter((model) => searchingProviders.has(model.provider)),
    [models.data],
  );

  useEffect(() => {
    if (picker.model || searching.length === 0) return;
    const chosen = searching.find((model) => model.recommended) ?? searching[0];
    if (chosen) {
      setPicker({
        model: { connectionId: chosen.connectionId, modelId: chosen.modelId },
        effort: null,
        compareWith: null,
      });
    }
  }, [searching, picker.model]);

  if (models.isLoading)
    return (
      <HeadedOnPhone title={t("work.research.title")}>
        <Loading />
      </HeadedOnPhone>
    );
  if (models.error)
    return (
      <HeadedOnPhone title={t("work.research.title")}>
        <ErrorState error={models.error} onRetry={() => void models.refetch()} />
      </HeadedOnPhone>
    );

  const selected = models.data?.models.find(
    (model) => model.connectionId === picker.model?.connectionId && model.modelId === picker.model?.modelId,
  );
  const canSearch = selected ? searchingProviders.has(selected.provider) : false;

  const submit = async (input: ComposerSubmit) => {
    if (!picker.model) return;
    const { conversation } = await api.createConversation({
      kind: "chat",
      model: picker.model,
      effort: picker.effort ?? undefined,
    });
    await api.send(conversation.id, {
      text: input.text,
      attachmentIds: input.attachments.map((attachment) => attachment.id),
      model: picker.model,
      effort: picker.effort,
      tools: { webSearch: true, research: true },
    });
    void client.invalidateQueries({ queryKey: keys.conversations("recent") });
    navigate(`/c/${conversation.id}`);
  };

  if (!models.data?.models.length) {
    return (
      <PlainScreen title={t("work.research.title")}>
        <EmptyState icon={<PlugsConnectedIcon size={26} />} title={t("work.research.noSearch")}>
          <Link className="btn p" to="/connect">
            {t("work.research.connect")}
          </Link>
        </EmptyState>
      </PlainScreen>
    );
  }

  return (
    <PlainScreen title={t("work.research.title")}>
      <div className="top desktop-only" />
      <div className="research-start">
        <div className="col">
          <div className="research-start-title">
            <span className="research-start-icon">
              <ResearchIcon size={20} />
            </span>
            <h1>{t("work.research.title")}</h1>
          </div>
          <p className="sub2 research-start-subtitle">{t("work.research.subtitle")}</p>
          <Composer
            key={draft.key}
            picker={picker}
            onPickerChange={setPicker}
            onSubmit={submit}
            placeholder={t("work.research.placeholder")}
            initialText={draft.text}
            autoFocus
          />
          {!canSearch ? (
            <div className="notice research-start-notice" role="status">
              <PlugsConnectedIcon size={18} />
              <div className="nx">
                {t("work.research.noSearch")}{" "}
                <Link to="/connect" className="accent">
                  {t("work.research.connect")}
                </Link>
              </div>
            </div>
          ) : null}
          <div className="research-examples">
            {examples.map((key) => (
              <button
                key={key}
                className="chip"
                onClick={() => setDraft((current) => ({ text: t(key), key: current.key + 1 }))}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </PlainScreen>
  );
}
