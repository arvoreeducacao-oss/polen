import {
  maxMicrosPerMillion,
  type CompanyAudience,
  type CompanyModelPrice,
  type CompanyModelRule,
  type MediaPrice,
} from "@polen/shared";

export function audienceReachesAnyone(audience: CompanyAudience): boolean {
  return audience.everyone || audience.groupIds.length > 0;
}

export function needsPriceFirst(rule: CompanyModelRule, next: CompanyAudience): boolean {
  return rule.kind === "model" && rule.price === null && !rule.mediaPrice && audienceReachesAnyone(next);
}

export function priceIsFromTable(rule: CompanyModelRule): boolean {
  return (
    rule.price !== null &&
    rule.knownPrice !== null &&
    rule.price.inputMicrosPerMillion === rule.knownPrice.inputMicrosPerMillion &&
    rule.price.outputMicrosPerMillion === rule.knownPrice.outputMicrosPerMillion
  );
}

export function priceIsAdjusted(rule: CompanyModelRule): boolean {
  return rule.price !== null && rule.knownPrice !== null && !priceIsFromTable(rule);
}

const gatewayProviders = new Set<string>(["vercel", "openrouter"]);

export function priceComesFromGateway(rule: CompanyModelRule): boolean {
  return rule.provider !== null && gatewayProviders.has(rule.provider);
}

export function mediaPriceShown(price: MediaPrice): number {
  return price.unit === "character" ? price.micros * 1_000 : price.micros;
}

export function priceText(micros: number | null): string {
  return micros === null ? "" : String(micros / 1_000_000);
}

export function parsePrice(text: string): number | null {
  const clean = text.trim().replace(/^\$/, "").replace(",", ".");
  if (!/^\d+(\.\d{0,6})?$/.test(clean)) return null;
  const micros = Math.round(Number(clean) * 1_000_000);
  return micros <= maxMicrosPerMillion ? micros : null;
}

export function readPrice(input: string, output: string): CompanyModelPrice | null {
  const inputMicrosPerMillion = parsePrice(input);
  const outputMicrosPerMillion = parsePrice(output);
  if (inputMicrosPerMillion === null || outputMicrosPerMillion === null) return null;
  return { inputMicrosPerMillion, outputMicrosPerMillion };
}

export function formatPrice(micros: number, locale: string): string {
  const usd = micros / 1_000_000;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
    maximumFractionDigits: 4,
  }).format(usd);
}
