import { useI18n } from "../../lib/i18n.tsx";
import { formatMoney } from "./format.ts";

export function useMoney(): (micros: number) => string {
  const { locale } = useI18n();
  return (micros) => formatMoney(micros, locale);
}
