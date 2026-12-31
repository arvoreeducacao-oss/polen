import { brand } from "../brand.ts";
import { en, type Catalog, type MessageKey } from "./en.ts";
import { ptBR } from "./pt-BR.ts";

export const locales = ["en", "pt-BR"] as const;
export type Locale = (typeof locales)[number];

const catalogs: Record<Locale, Catalog> = { en, "pt-BR": ptBR };

export type Vars = Record<string, string | number>;

function interpolate(template: string, vars: Vars | undefined): string {
  const filled: Vars = { brand: brand.name, ...vars };
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in filled ? String(filled[name]) : match));
}

export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(en, key);
}

export function translate(locale: Locale, key: MessageKey, vars?: Vars): string {
  const template = catalogs[locale][key] ?? en[key];
  return interpolate(template, vars);
}

type PluralBase<K> = K extends `${infer Base}_other` ? Base : never;
export type PluralKey = PluralBase<MessageKey>;

export function translatePlural(locale: Locale, key: PluralKey, count: number, vars?: Vars): string {
  const catalog = catalogs[locale];
  const zeroKey = `${key}_zero` as MessageKey;
  if (count === 0 && zeroKey in catalog) return interpolate(catalog[zeroKey], { count, ...vars });
  const form = new Intl.PluralRules(locale).select(count);
  const formKey = `${key}_${form}` as MessageKey;
  const otherKey = `${key}_other` as MessageKey;
  const template = formKey in catalog ? catalog[formKey] : catalog[otherKey];
  return interpolate(template, { count, ...vars });
}

export function resolveLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    if (tag.toLowerCase().startsWith("pt")) return "pt-BR";
    if (tag.toLowerCase().startsWith("en")) return "en";
  }
  return "en";
}

export type { MessageKey };
