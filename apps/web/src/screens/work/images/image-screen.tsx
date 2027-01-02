import { CircleNotchIcon, PlugsConnectedIcon, SparkleIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { PictureIcon } from "../../../components/icons.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  ImageErrorCode,
  estimateImageCostUsd,
  imageSizes,
  mediaModelById,
  type ArtifactSummary,
  type ImageConnection,
  type ImageSize,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { EmptyState, ErrorState, Loading } from "../../../components/states.tsx";
import { ApiError, request } from "../../../lib/api.ts";
import { useI18n } from "../../../lib/i18n.tsx";
import { HeadedOnPhone, PlainScreen } from "../../../phone/plain-screen.tsx";
import { keys } from "../../../lib/queries.ts";
import { SelectMenu } from "../../../components/select-menu.tsx";

const examples: MessageKey[] = ["work.image.example1", "work.image.example2", "work.image.example3"];

const sizeKeys: Record<ImageSize, MessageKey> = {
  square: "work.image.size.square",
  portrait: "work.image.size.portrait",
  landscape: "work.image.size.landscape",
};

const imageApi = {
  connections: () => request<{ connections: ImageConnection[] }>("/api/images/connections"),
  create: (body: { prompt: string; connectionId: string; model: string; size: ImageSize }) =>
    request<{ conversationId: string; artifact: ArtifactSummary }>("/api/images", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

export function ImageScreen() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const client = useQueryClient();
  const connections = useQuery({
    queryKey: ["images", "connections"],
    queryFn: async () => (await imageApi.connections()).connections,
  });
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<ImageSize>("square");
  const [choice, setChoice] = useState<{ connectionId: string; model: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ImageErrorCode | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const first = connections.data?.[0];
    if (!choice && first) setChoice({ connectionId: first.connectionId, model: first.defaultModel });
  }, [connections.data, choice]);

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [prompt]);

  const cost = useMemo(() => {
    if (!choice) return null;
    return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(
      estimateImageCostUsd(choice.model, size),
    );
  }, [choice, size, locale]);

  if (connections.isLoading)
    return (
      <HeadedOnPhone title={t("work.image.title")}>
        <Loading />
      </HeadedOnPhone>
    );
  if (connections.error)
    return (
      <HeadedOnPhone title={t("work.image.title")}>
        <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
      </HeadedOnPhone>
    );
  if (!connections.data?.length) {
    return (
      <PlainScreen title={t("work.image.title")}>
        <EmptyState icon={<PictureIcon size={26} />} title={t("work.image.empty")}>
          <p className="sub2">{t("work.image.emptyHelp")}</p>
          <Link className="btn p" to="/connect">
            <PlugsConnectedIcon size={15} />
            {t("work.image.connect")}
          </Link>
        </EmptyState>
      </PlainScreen>
    );
  }

  const create = async () => {
    if (!choice || !prompt.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await imageApi.create({ prompt: prompt.trim(), size, ...choice });
      void client.invalidateQueries({ queryKey: keys.conversations("recent") });
      navigate(`/c/${result.conversationId}?artifact=${result.artifact.id}&v=${result.artifact.latestVersion}`);
    } catch (caught) {
      const code = caught instanceof ApiError ? ImageErrorCode.safeParse(caught.code) : null;
      setError(code?.success ? code.data : "unknown");
      setBusy(false);
    }
  };

  return (
    <PlainScreen title={t("work.image.title")}>
      <div className="top desktop-only" />
      <div className="research-start">
        <div className="col">
          <div className="research-start-title">
            <span className="research-start-icon">
              <PictureIcon size={20} />
            </span>
            <h1>{t("work.image.title")}</h1>
          </div>
          <p className="sub2 research-start-subtitle">{t("work.image.subtitle")}</p>
          <form
            className="composer image-composer"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <textarea
              ref={area}
              rows={2}
              value={prompt}
              autoFocus
              disabled={busy}
              placeholder={t("work.image.placeholder")}
              aria-label={t("work.image.title")}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void create();
                }
              }}
            />
            <div className="ctools image-tools">
              <div className="seg" role="radiogroup" aria-label={t("work.image.size")}>
                {imageSizes.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={size === value}
                    className={size === value ? "on" : ""}
                    onClick={() => setSize(value)}
                  >
                    {t(sizeKeys[value])}
                  </button>
                ))}
              </div>
              <span className="sp" />
              <SelectMenu
                className="field image-model"
                label={t("work.image.model")}
                value={choice ? `${choice.connectionId}::${choice.model}` : ""}
                groups={connections.data.map((connection) => ({
                  label: connection.label,
                  options: connection.models.map((model) => ({
                    value: `${connection.connectionId}::${model}`,
                    label: mediaModelById(model)?.label ?? model,
                  })),
                }))}
                onChange={(value) => {
                  const [connectionId, model] = value.split("::");
                  if (connectionId && model) setChoice({ connectionId, model });
                }}
              />
              <button className="btn p sm" type="submit" disabled={!prompt.trim() || busy || !choice}>
                {busy ? <CircleNotchIcon size={15} className="spin" /> : <SparkleIcon size={15} />}
                {t("work.image.create")}
              </button>
            </div>
          </form>
          {cost ? <p className="faint image-cost">{t("work.image.cost", { cost })}</p> : null}
          {busy ? (
            <div className="card image-progress" role="status">
              <div className="skeleton image-skeleton" />
              <span className="muted">{t("work.image.creating")}</span>
            </div>
          ) : null}
          {error ? (
            <div className="notice error image-error" role="alert">
              <WarningCircleIcon size={18} />
              <div className="nx">{t(`work.image.error.${error}` as MessageKey)}</div>
            </div>
          ) : null}
          {!busy ? (
            <div className="research-examples">
              {examples.map((key) => (
                <button key={key} type="button" className="chip" onClick={() => setPrompt(t(key))}>
                  {t(key)}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </PlainScreen>
  );
}
