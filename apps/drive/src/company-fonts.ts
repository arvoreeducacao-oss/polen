import { z } from "zod";
import { deviceHeaders, signDeviceCall } from "@polen/identity/device";
import type { Sql } from "@polen/service";
import { MyCompanyFonts, mentionsFontFamily, type CompanyFont } from "@polen/shared";

export const companyFontsPath = "/org/internal/fonts";

const listTtlMs = 5 * 60_000;
const maxCachedFiles = 48;

export type CompanyFontCss = { css: string; families: string[] };

export type CompanyFontSource = { css: (personId: string, text: string) => Promise<CompanyFontCss> };

type PersonFonts = { orgId: string; fonts: CompanyFont[] };

const OrgIdRow = z.object({ org_id: z.string().nullable() });

export class OrgCompanyFonts implements CompanyFontSource {
  private readonly sql: Sql;
  private readonly orgUrl: string;
  private readonly orgKey: Buffer;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly lists = new Map<string, { at: number; found: Promise<PersonFonts | null> }>();
  private readonly files = new Map<string, Promise<string | null>>();

  constructor(options: {
    sql: Sql;
    orgUrl: string;
    orgKey: Buffer;
    fetch?: typeof fetch;
    timeoutMs?: number;
    now?: () => number;
  }) {
    this.sql = options.sql;
    this.orgUrl = new URL(options.orgUrl).origin;
    this.orgKey = options.orgKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  async css(personId: string, text: string): Promise<CompanyFontCss> {
    const lowerText = text.toLowerCase();
    const found = await this.fontsOf(personId);
    if (!found) return { css: "", families: [] };
    const used = found.fonts.filter((font) => mentionsFontFamily(lowerText, font.family));
    const rules = await Promise.all(
      used.map(async (font) => {
        const data = await this.fileOf(found.orgId, font);
        return data
          ? `@font-face{font-family:${JSON.stringify(font.family)};font-style:${font.style};font-weight:${font.weight};src:url(${data})}`
          : "";
      }),
    );
    return {
      css: rules.filter(Boolean).join("\n"),
      families: [...new Set(used.filter((_, at) => rules[at]).map((font) => font.family))],
    };
  }

  private fontsOf(personId: string): Promise<PersonFonts | null> {
    const cached = this.lists.get(personId);
    if (cached && this.now() - cached.at <= listTtlMs) return cached.found;
    const found = this.askFonts(personId).catch(() => null);
    this.lists.set(personId, { at: this.now(), found });
    return found;
  }

  private async askFonts(personId: string): Promise<PersonFonts | null> {
    const person = await this.sql.query("SELECT org_id FROM people WHERE id = $1", [personId]);
    const orgId = person.rows[0] ? OrgIdRow.parse(person.rows[0]).org_id : null;
    if (!orgId) return null;
    const response = await this.get(`${companyFontsPath}/${encodeURIComponent(orgId)}`);
    return response ? { orgId, fonts: MyCompanyFonts.parse(await response.json()).fonts } : null;
  }

  private fileOf(orgId: string, font: CompanyFont): Promise<string | null> {
    const known = this.files.get(font.sha256);
    if (known) return known;
    const target = `${companyFontsPath}/${encodeURIComponent(orgId)}/files/${encodeURIComponent(font.skillId)}/${font.sha256}`;
    const pending = this.get(target)
      .then(async (response) =>
        response
          ? `data:application/octet-stream;base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`
          : null,
      )
      .catch(() => null);
    if (this.files.size >= maxCachedFiles) this.files.delete(this.files.keys().next().value as string);
    this.files.set(font.sha256, pending);
    void pending.then((data) => {
      if (!data) this.files.delete(font.sha256);
    });
    return pending;
  }

  private async get(target: string): Promise<Response | null> {
    const response = await this.fetchImpl(`${this.orgUrl}${target}`, {
      headers: {
        ...deviceHeaders(
          signDeviceCall({
            key: this.orgKey,
            device: { kind: "service", name: "drive" },
            method: "GET",
            target,
            body: "",
          }),
        ),
      },
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    return response.ok ? response : null;
  }
}
