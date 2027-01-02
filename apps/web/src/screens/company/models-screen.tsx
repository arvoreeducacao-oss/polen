import {
  CaretDownIcon,
  CaretRightIcon,
  CircleNotchIcon,
  InfoIcon,
  PencilSimpleIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import type {
  CompanyAudience,
  CompanyLimitSubject,
  CompanyModelPrice,
  CompanyModelRule,
  CompanyPersonRow,
  CompanySpendLimit,
  MediaPrice,
  ProviderId,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { HelpTip } from "../../components/help-tip.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { dollarsToMicros, microsToDollars } from "../personalize/api.ts";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { companyApi, companyKeys } from "./api.ts";
import {
  formatPrice,
  mediaPriceShown,
  needsPriceFirst,
  priceComesFromGateway,
  priceIsAdjusted,
  priceIsFromTable,
  priceText,
  readPrice,
} from "./prices.ts";
import { costTier, groupRules, ownerName, visibleRules, type CostTier, type RuleGroup } from "./model-groups.ts";
import { hasLimit, sortLimits, toggleAudience, withEveryGroup } from "./rules.ts";
import { AiTasksSection } from "./ai-tasks-section.tsx";
import { useMoney } from "./money.ts";
import { PersonPicker } from "./person-picker.tsx";
import { useCompanyMe, useGroups, useModelRules, useSpendLimits } from "./queries.ts";
import { SetupGuide } from "./setup-guide.tsx";
import { Dialog, RowMenu } from "./ui.tsx";
import "./company.css";
import { ControlSkeleton } from "../../components/row-skeletons.tsx";
import { TableSkeleton } from "./table-skeleton.tsx";

type GroupName = { id: string; name: string };

function ruleLogo(rule: CompanyModelRule): ProviderId | null {
  if (rule.key === "engine:claude_code") return "claude_code";
  if (rule.key === "engine:codex") return "codex";
  return rule.provider;
}

type PriceRequest = { rule: CompanyModelRule; grant: { audience: CompanyAudience; who: string } | null };

function AccessCell({
  rule,
  group,
  label,
  onNeedsPrice,
}: {
  rule: CompanyModelRule;
  group: GroupName | null;
  label: string;
  onNeedsPrice: (request: PriceRequest) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (audience: CompanyAudience) => companyApi.setModelRule(rule.key, { audience }),
    onSettled: () => void client.invalidateQueries({ queryKey: companyKeys.models }),
  });
  const checked = group ? rule.audience.everyone || rule.audience.groupIds.includes(group.id) : rule.audience.everyone;
  const disabled = save.isPending || (group !== null && rule.audience.everyone);
  const locked = rule.kind === "model" && rule.price === null && !checked;
  return (
    <span className="co-cell" role="cell">
      <input
        type="checkbox"
        className={`co-check${locked ? " co-check-locked" : ""}`}
        checked={checked}
        disabled={disabled}
        title={locked ? t("company.models.needsPrice", { model: rule.label }) : undefined}
        onChange={() => {
          const next = toggleAudience(rule.audience, group?.id ?? null);
          if (needsPriceFirst(rule, next)) {
            onNeedsPrice({
              rule,
              grant: { audience: next, who: group?.name ?? t("company.audience.everyone") },
            });
            return;
          }
          save.mutate(next);
        }}
        aria-label={label}
      />
    </span>
  );
}

const mediaPriceLabels: Record<MediaPrice["unit"], MessageKey> = {
  character: "company.models.pricePerCharacters",
  second: "company.models.pricePerSecond",
  image: "company.models.pricePerImage",
};

function priceSource(rule: CompanyModelRule): MessageKey {
  if (!priceIsFromTable(rule)) return "company.models.priceSourceAdmin";
  return priceComesFromGateway(rule) ? "company.models.priceSourceGateway" : "company.models.priceSourcePolen";
}

function usePriceLabel() {
  const { t, locale } = useI18n();
  return (price: CompanyModelPrice) =>
    t("company.models.price", {
      input: formatPrice(price.inputMicrosPerMillion, locale),
      output: formatPrice(price.outputMicrosPerMillion, locale),
    });
}

function PriceCell({
  rule,
  failed,
  onEdit,
}: {
  rule: CompanyModelRule;
  failed: boolean;
  onEdit: (request: PriceRequest) => void;
}) {
  const { t, locale } = useI18n();
  const priceLabel = usePriceLabel();
  if (rule.kind === "engine")
    return (
      <span className="faint co-small" role="cell">
        {t("company.models.enginePrice")}
      </span>
    );
  if (rule.mediaPrice)
    return (
      <span className="co-price" role="cell">
        <span className="num" title={t("company.models.priceSourcePolen")}>
          {t(mediaPriceLabels[rule.mediaPrice.unit], { price: formatPrice(mediaPriceShown(rule.mediaPrice), locale) })}
        </span>
      </span>
    );
  if (!rule.price)
    return (
      <span className="co-price" role="cell">
        <span className="tag warn">
          <WarningCircleIcon size={12} />
          {t("company.models.noPrice")}
        </span>
        <button
          className="co-link"
          aria-label={t("company.models.setPriceFor", { model: rule.label })}
          onClick={() => onEdit({ rule, grant: null })}
        >
          {t("company.models.setPrice")}
        </button>
      </span>
    );
  return (
    <span className="co-price" role="cell">
      <span className="num" title={t(priceSource(rule))}>
        {priceLabel(rule.price)}
      </span>
      {rule.tiered && priceIsFromTable(rule) ? (
        <span className="co-tiered" title={t("company.models.tieredHelp")}>
          {t("company.models.tiered")}
        </span>
      ) : null}
      {priceIsAdjusted(rule) && rule.knownPrice ? (
        <span className="co-tiered" title={t("company.models.adjustedHelp", { price: priceLabel(rule.knownPrice) })}>
          {t("company.models.adjusted")}
        </span>
      ) : null}
      {failed ? (
        <span className="co-price-failed" role="alert" title={t("company.models.priceFailed")}>
          <WarningCircleIcon size={14} />
          <span className="sr-only">{t("company.models.priceFailed")}</span>
        </span>
      ) : null}
    </span>
  );
}

function PriceDialog({ request, onClose }: { request: PriceRequest; onClose: () => void }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const { rule, grant } = request;
  const sourcePrice = priceIsAdjusted(rule) ? rule.knownPrice : null;
  const [input, setInput] = useState(priceText(rule.price?.inputMicrosPerMillion ?? null));
  const [output, setOutput] = useState(priceText(rule.price?.outputMicrosPerMillion ?? null));
  const price = readPrice(input, output);
  const save = useMutation({
    mutationFn: (next: CompanyModelPrice | null) =>
      companyApi.setModelRule(rule.key, grant ? { price: next, audience: grant.audience } : { price: next }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: companyKeys.models });
      onClose();
    },
  });
  const hint = !rule.price
    ? t("company.models.priceUnknown")
    : priceIsFromTable(rule)
      ? t(priceComesFromGateway(rule) ? "company.models.priceFromGateway" : "company.models.priceFromPolen")
      : t("company.models.priceFromAdmin");
  return (
    <Dialog labelledBy="company-price-title" onClose={onClose}>
      <h2 className="h2" id="company-price-title">
        {t(rule.price ? "company.models.editPriceFor" : "company.models.setPriceFor", { model: rule.label })}
      </h2>
      <p className="sub2">{t("company.models.priceHelp")}</p>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (price && !save.isPending) save.mutate(price);
        }}
      >
        <div className="co-price-fields">
          <label className="co-label">
            <span className="lbl">{t("company.models.priceInput")}</span>
            <span className="field num co-money">
              <span className="faint">$</span>
              <input
                inputMode="decimal"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="0.00"
                autoFocus
              />
            </span>
          </label>
          <label className="co-label">
            <span className="lbl">{t("company.models.priceOutput")}</span>
            <span className="field num co-money">
              <span className="faint">$</span>
              <input
                inputMode="decimal"
                value={output}
                onChange={(event) => setOutput(event.target.value)}
                placeholder="0.00"
              />
            </span>
          </label>
        </div>
        {hint ? (
          <p className="co-foot">
            <InfoIcon size={14} />
            {hint}
          </p>
        ) : null}
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t("company.models.priceFailed")}
          </div>
        ) : null}
        <div className="dialog-actions">
          {sourcePrice ? (
            <button type="button" className="btn g" disabled={save.isPending} onClick={() => save.mutate(null)}>
              {t(priceComesFromGateway(rule) ? "company.models.useGatewayPrice" : "company.models.usePolenPrice", {
                price: t("company.models.price", {
                  input: formatPrice(sourcePrice.inputMicrosPerMillion, locale),
                  output: formatPrice(sourcePrice.outputMicrosPerMillion, locale),
                }),
              })}
            </button>
          ) : null}
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={save.isPending || !price}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {grant ? t("company.models.savePriceAllow", { who: grant.who }) : t("company.models.savePrice")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const ownerLogos: Partial<Record<string, ProviderId>> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  mistral: "mistral",
};

function OwnerMark({ owner }: { owner: string }) {
  const logo = ownerLogos[owner];
  if (logo) return <ProviderLogo provider={logo} size={15} />;
  return (
    <span className="co-owner-mark" aria-hidden="true">
      {ownerName(owner).charAt(0).toUpperCase()}
    </span>
  );
}

const costTierLabel: Record<CostTier, MessageKey> = {
  1: "company.models.costLow",
  2: "company.models.costMedium",
  3: "company.models.costHigh",
};

function CostBadge({ rule }: { rule: CompanyModelRule }) {
  const { t } = useI18n();
  const tier = costTier(rule.price);
  if (tier === null) return null;
  return (
    <span className="tag co-cost" title={t(costTierLabel[tier])} aria-label={t(costTierLabel[tier])}>
      {"$".repeat(tier)}
    </span>
  );
}

function MatrixRow({
  rule,
  groups,
  columns,
  company,
  onPrice,
}: {
  rule: CompanyModelRule;
  groups: GroupName[];
  columns: string;
  company: string;
  onPrice: (request: PriceRequest) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const priceLabel = usePriceLabel();
  const reset = useMutation({
    mutationFn: () => companyApi.setModelRule(rule.key, { price: null }),
    onSuccess: () => void client.invalidateQueries({ queryKey: companyKeys.models }),
  });
  const logo = rule.kind === "engine" ? ruleLogo(rule) : null;
  const label = rule.kind === "engine" ? t("company.models.agentOnKey", { agent: rule.label, company }) : rule.label;
  const sourcePrice = priceIsAdjusted(rule) ? rule.knownPrice : null;
  return (
    <div className="co-row co-matrix-row" role="row" style={{ gridTemplateColumns: columns }}>
      <span className="co-model" role="cell">
        {logo ? <ProviderLogo provider={logo} size={15} /> : null}
        <span className="co-ellipsis" title={rule.modelId ?? undefined}>
          {label}
        </span>
        <CostBadge rule={rule} />
      </span>
      <PriceCell rule={rule} failed={reset.isError} onEdit={onPrice} />
      <AccessCell
        rule={rule}
        group={null}
        label={t("company.models.allow", { model: label, who: t("company.audience.everyone") })}
        onNeedsPrice={onPrice}
      />
      {groups.map((group) => (
        <AccessCell
          key={group.id}
          rule={rule}
          group={group}
          label={t("company.models.allow", { model: label, who: group.name })}
          onNeedsPrice={onPrice}
        />
      ))}
      {rule.kind === "engine" || rule.mediaPrice ? (
        <span role="cell" />
      ) : (
        <RowMenu
          label={t("company.models.moreFor", { model: label })}
          busy={reset.isPending}
          actions={[
            {
              label: t(rule.price ? "company.models.changePrice" : "company.models.setPriceAction"),
              onSelect: () => onPrice({ rule, grant: null }),
            },
            ...(sourcePrice
              ? [
                  {
                    label: t(
                      priceComesFromGateway(rule) ? "company.models.useGatewayPrice" : "company.models.usePolenPrice",
                      { price: priceLabel(sourcePrice) },
                    ),
                    onSelect: () => reset.mutate(),
                  },
                ]
              : []),
          ]}
        />
      )}
    </div>
  );
}

function ModelMatrix({ rows, groups, company }: { rows: CompanyModelRule[]; groups: GroupName[]; company: string }) {
  const { t, plural } = useI18n();
  const [pricing, setPricing] = useState<PriceRequest | null>(null);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const columns = `minmax(180px, 1.4fr) 150px repeat(${groups.length + 1}, minmax(72px, 1fr)) 36px`;
  const searching = query.trim() !== "";
  const total = visibleRules(rows, { query: "", showAll }).length;
  const shown = groupRules(visibleRules(rows, { query, showAll }));
  const isOpen = (group: RuleGroup) => opened[group.owner] ?? (searching || shown.length === 1 || group.allowed > 0);
  return (
    <>
      <div className="co-model-tools">
        <label className="field co-search co-model-search">
          <SearchIcon size={15} className="faint" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={plural("company.models.search", total)}
            aria-label={plural("company.models.search", total)}
          />
        </label>
        <label className="co-show-all">
          <input
            type="checkbox"
            className="co-check"
            checked={showAll}
            onChange={(event) => setShowAll(event.target.checked)}
          />
          {t("company.models.showAll")}
        </label>
      </div>
      <div className="card co-table co-scroll-x" role="table">
        <div className="co-row co-head" role="row" style={{ gridTemplateColumns: columns }}>
          <span role="columnheader">{t("company.models.colModel")}</span>
          <span role="columnheader">{t("company.models.colPrice")}</span>
          <span role="columnheader" className="co-cell">
            {t("company.audience.everyone")}
          </span>
          {groups.map((group) => (
            <span key={group.id} role="columnheader" className="co-cell co-ellipsis">
              {group.name}
            </span>
          ))}
          <span role="columnheader">
            <span className="sr-only">{t("company.models.colActions")}</span>
          </span>
        </div>
        {shown.length === 0 ? (
          <div className="co-row co-own-skills faint" role="row">
            <span role="cell">{t("company.models.noMatch", { query: query.trim() })}</span>
          </div>
        ) : null}
        {shown.map((group) => {
          const open = isOpen(group);
          return (
            <Fragment key={group.owner}>
              <div className="co-row co-model-group" role="row">
                <span role="cell" className="co-model-group-cell">
                  <button
                    type="button"
                    className="co-model-group-toggle"
                    aria-expanded={open}
                    onClick={() => setOpened((current) => ({ ...current, [group.owner]: !open }))}
                  >
                    {open ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
                    <OwnerMark owner={group.owner} />
                    <span className="co-model-group-name">{group.name}</span>
                    <span className="faint co-small">{group.rules.length}</span>
                  </button>
                  <span className={group.allowed > 0 ? "co-model-group-allowed" : "faint co-small"}>
                    {group.allowed > 0
                      ? plural("company.models.allowedCount", group.allowed)
                      : t("company.models.noneAllowed")}
                  </span>
                </span>
              </div>
              {open
                ? group.rules.map((rule) => (
                    <MatrixRow
                      key={rule.key}
                      rule={rule}
                      groups={groups}
                      columns={columns}
                      company={company}
                      onPrice={setPricing}
                    />
                  ))
                : null}
            </Fragment>
          );
        })}
      </div>
      {pricing ? <PriceDialog request={pricing} onClose={() => setPricing(null)} /> : null}
    </>
  );
}

function LimitDialog({ limit, onClose }: { limit: CompanySpendLimit | null; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [person, setPerson] = useState<CompanyPersonRow | null>(null);
  const [perPerson, setPerPerson] = useState(microsToDollars(limit?.perPersonMicros ?? null));
  const [total, setTotal] = useState(microsToDollars(limit?.totalMicros ?? null));
  const subject: CompanyLimitSubject | null = limit ? limit.subject : person ? { kind: "person", id: person.id } : null;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: companyKeys.limits });
    void client.invalidateQueries({ queryKey: ["company", "people"] });
  };
  const save = useMutation({
    mutationFn: async (action: "save" | "remove") => {
      if (!subject) return;
      if (action === "remove" && subject.kind === "person") {
        await companyApi.removePersonLimit(subject.id);
        return;
      }
      await companyApi.putLimit({
        subject,
        perPersonMicros: action === "remove" ? null : dollarsToMicros(perPerson),
        totalMicros: action === "remove" || subject.kind !== "group" ? null : dollarsToMicros(total),
      });
    },
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  const name = !limit
    ? t("company.limits.forPerson")
    : limit.subject.kind === "default"
      ? t("company.limits.everyoneElse")
      : (limit.name ?? "");
  const isGroup = limit?.subject.kind === "group";
  const removable = limit !== null && limit.subject.kind !== "default" && hasLimit(limit);

  return (
    <Dialog labelledBy="company-limit-title" onClose={onClose}>
      <h2 className="h2" id="company-limit-title">
        {limit ? t("company.limits.dialogTitle", { name }) : t("company.limits.forPerson")}
      </h2>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (subject && !save.isPending) save.mutate("save");
        }}
      >
        {limit ? null : (
          <div className="co-label">
            <span className="lbl">{t("company.limits.person")}</span>
            <PersonPicker value={person} onChange={setPerson} />
          </div>
        )}
        <label className="co-label">
          <span className="lbl">{isGroup ? t("company.limits.perPersonInGroup") : t("company.limits.perPerson")}</span>
          <span className="field num co-money">
            <span className="faint">$</span>
            <input
              inputMode="decimal"
              value={perPerson}
              onChange={(event) => setPerPerson(event.target.value)}
              placeholder="60"
            />
          </span>
          <span className="help">{t("company.limits.emptyMeansNone")}</span>
        </label>
        {isGroup ? (
          <label className="co-label">
            <span className="lbl">{t("company.limits.total")}</span>
            <span className="field num co-money">
              <span className="faint">$</span>
              <input
                inputMode="decimal"
                value={total}
                onChange={(event) => setTotal(event.target.value)}
                placeholder="4000"
              />
            </span>
          </label>
        ) : null}
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t("prefs.saveFailed")}
          </div>
        ) : null}
        <div className="dialog-actions">
          {removable ? (
            <button
              type="button"
              className="btn co-danger"
              disabled={save.isPending}
              onClick={() => save.mutate("remove")}
            >
              {t("company.limits.remove")}
            </button>
          ) : null}
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={save.isPending || !subject}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function LimitRow({ limit, warnAt, onEdit }: { limit: CompanySpendLimit; warnAt: number; onEdit: () => void }) {
  const money = useMoney();
  const { t } = useI18n();
  const name = limit.subject.kind === "default" ? t("company.limits.everyoneElse") : (limit.name ?? "");
  const percent = limit.totalMicros
    ? Math.min(100, Math.round((limit.monthSpendMicros / limit.totalMicros) * 100))
    : null;
  const near = percent !== null && percent >= warnAt;
  return (
    <div className="co-row limits-grid" role="row">
      <span className="co-two" role="cell">
        {name}
        {limit.subject.kind === "person" ? <span>{t("company.limits.personRow")}</span> : null}
      </span>
      <span className="num" role="cell">
        {limit.perPersonMicros !== null ? (
          money(limit.perPersonMicros)
        ) : (
          <span className="faint">{t("company.limits.none")}</span>
        )}
      </span>
      <span className="num" role="cell">
        {limit.totalMicros !== null ? (
          money(limit.totalMicros)
        ) : (
          <span className="faint">{limit.subject.kind === "group" ? t("company.limits.none") : "–"}</span>
        )}
      </span>
      <span className="co-meter-cell" role="cell">
        {percent !== null ? (
          <span className={`meter${near ? " w" : ""}`} aria-hidden="true">
            <b style={{ width: `${percent}%` }} />
          </span>
        ) : null}
        <span className={`num${near ? " co-warn-text" : " faint"}`}>
          {money(limit.monthSpendMicros)}
          {near ? ` · ${percent}%` : ""}
        </span>
      </span>
      <span className="co-end" role="cell">
        <button className="ib" onClick={onEdit} aria-label={t("company.limits.edit", { name })}>
          <PencilSimpleIcon size={15} />
        </button>
      </span>
    </div>
  );
}

export function ModelsScreen() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const rules = useModelRules();
  const limits = useSpendLimits();
  const groups = useGroups();
  const [editing, setEditing] = useState<CompanySpendLimit | null | "new">(null);
  const company = me.data?.company.name ?? "";

  return (
    <SettingsPage width="wide" title={t("company.models.title")} help={<p>{t("company.models.applyNote")}</p>}>
      <div className="co-page">
        <SetupGuide />
        <div className="co-section-head">
          <div className="help-head">
            <h2 className="h2">{t("company.models.matrixTitle")}</h2>
            <HelpTip label={t("common.helpAbout", { topic: t("company.models.matrixTitle") })}>
              <p>{t("company.models.matrixNote")}</p>
            </HelpTip>
          </div>
        </div>
        {rules.isLoading ? (
          <>
            <div className="co-model-tools skeleton-row" aria-hidden="true">
              <ControlSkeleton shape="choice" />
            </div>
            <TableSkeleton grid="co-matrix-skeleton" columns={5} rows={6} actions />
          </>
        ) : rules.error || !rules.data ? (
          <ErrorState error={rules.error} onRetry={() => void rules.refetch()} />
        ) : rules.data.rows.length === 0 ? (
          <EmptyState icon={<SlidersHorizontalIcon size={24} />} title={t("company.models.empty")} />
        ) : (
          <ModelMatrix rows={rules.data.rows} groups={rules.data.groups} company={company} />
        )}

        <div className="co-section-head">
          <div className="help-head">
            <h2 className="h2">{t("company.limits.title")}</h2>
            {limits.data ? (
              <HelpTip label={t("common.helpAbout", { topic: t("company.limits.title") })}>
                <p>{t("company.limits.note", { warn: limits.data.warnAtPercent, company })}</p>
              </HelpTip>
            ) : null}
          </div>
          <button className="btn sm" onClick={() => setEditing("new")}>
            <PlusIcon size={14} />
            {t("company.limits.forPerson")}
          </button>
        </div>
        <p className="sub2 co-limit-scope">{t("company.limits.scope")}</p>
        {limits.isLoading ? (
          <TableSkeleton grid="limits-grid" columns={5} rows={3} actions />
        ) : limits.error || !limits.data ? (
          <ErrorState error={limits.error} onRetry={() => void limits.refetch()} />
        ) : (
          <div className="card co-table" role="table">
            <div className="co-row co-head limits-grid" role="row">
              <span role="columnheader">{t("company.limits.colWho")}</span>
              <span role="columnheader">{t("company.limits.colEach")}</span>
              <span role="columnheader">{t("company.limits.colTotal")}</span>
              <span role="columnheader">{t("company.limits.colMonth")}</span>
              <span role="columnheader" />
            </div>
            {sortLimits(withEveryGroup(limits.data.limits, groups.data ?? [])).map((limit) => (
              <LimitRow
                key={JSON.stringify(limit.subject)}
                limit={limit}
                warnAt={limits.data.warnAtPercent}
                onEdit={() => setEditing(limit)}
              />
            ))}
          </div>
        )}

        {rules.data && rules.data.rows.length > 0 ? <AiTasksSection rules={rules.data.rows} company={company} /> : null}
      </div>
      {editing ? <LimitDialog limit={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </SettingsPage>
  );
}
