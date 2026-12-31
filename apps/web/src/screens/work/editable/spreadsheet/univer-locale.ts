import { LocaleType, merge, type ILanguagePack } from "@univerjs/core";
import type { Locale } from "@polen/shared/i18n";

export type UniverLocale = { type: LocaleType; pack: ILanguagePack };

type LocaleModule = { default: ILanguagePack };

function combine(type: LocaleType, modules: LocaleModule[]): UniverLocale {
  return { type, pack: merge({}, ...modules.map((module) => module.default)) as ILanguagePack };
}

export async function loadUniverLocale(locale: Locale): Promise<UniverLocale> {
  if (locale === "pt-BR") {
    return combine(
      LocaleType.PT_BR,
      await Promise.all([
        import("@univerjs/design/locale/pt-BR"),
        import("@univerjs/ui/locale/pt-BR"),
        import("@univerjs/docs-ui/locale/pt-BR"),
        import("@univerjs/engine-formula/locale/pt-BR"),
        import("@univerjs/sheets/locale/pt-BR"),
        import("@univerjs/sheets-ui/locale/pt-BR"),
        import("@univerjs/sheets-formula/locale/pt-BR"),
        import("@univerjs/sheets-formula-ui/locale/pt-BR"),
        import("@univerjs/sheets-numfmt-ui/locale/pt-BR"),
      ]),
    );
  }
  return combine(
    LocaleType.EN_US,
    await Promise.all([
      import("@univerjs/design/locale/en-US"),
      import("@univerjs/ui/locale/en-US"),
      import("@univerjs/docs-ui/locale/en-US"),
      import("@univerjs/engine-formula/locale/en-US"),
      import("@univerjs/sheets/locale/en-US"),
      import("@univerjs/sheets-ui/locale/en-US"),
      import("@univerjs/sheets-formula/locale/en-US"),
      import("@univerjs/sheets-formula-ui/locale/en-US"),
      import("@univerjs/sheets-numfmt-ui/locale/en-US"),
    ]),
  );
}
