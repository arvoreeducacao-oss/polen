import type { z } from "zod";
import {
  AgentVoiceError,
  AgentVoiceToken,
  CompanyErrorCode,
  CompanySkillBody,
  CompanySkillFileDigest,
  DecisionsResult,
  ManagedConnectorCallResult,
  ManagedConnectorLiveTools,
  ManagedConnectorWidgetTool,
  ManagedConnectorResourceResult,
  MyCompany,
  MyCompanyFonts,
  PhoneWidget,
  agentInputFilesPath,
  maxAgentInputFileBytes,
  maxSkillFileBytes,
  ProxyToken,
  TurnFile,
  WorkloadIdentityTokens,
  agentVoiceTokenPath,
  myPhoneWidgetsPath,
  workloadIdentityTokensPath,
  type CompanyChatUploadBody,
  type CompanyFont,
  type CompanyIncognitoUploadBody,
  type DecisionsBody,
  type KeepPhoneWidgetBody,
  type ManagedConnectorLiveTool,
  type ProxyTokenBody,
} from "@polen/shared";
import { orgApiPrefix, type OrgUpstream } from "./forward.ts";
import { deviceRevoked, revokedAnswer } from "./revoked.ts";
import { deviceHeaders } from "@polen/identity/device";

const managedTimeoutMs = 58_000;
const decisionsTimeoutMs = 35_000;
const identityTimeoutMs = 5_000;

export class CompanyUnavailable extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null = null) {
    super(`company_unavailable_${status}`);
    this.status = status;
    this.code = code;
  }
}

export type CompanyClientOptions = {
  upstream: () => OrgUpstream | null;
  fetch?: typeof fetch;
  now?: () => number;
  freshMs?: number;
  timeoutMs?: number;
  onRevoked?: () => void;
};

export class CompanyClient {
  private readonly upstream: () => OrgUpstream | null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly freshMs: number;
  private readonly timeoutMs: number;
  private readonly onRevoked: () => void;
  private cached: { company: MyCompany; at: number; base: string } | null = null;
  private pending: Promise<MyCompany | null> | null = null;

  constructor(options: CompanyClientOptions) {
    this.upstream = options.upstream;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
    this.freshMs = options.freshMs ?? 30_000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.onRevoked = options.onRevoked ?? (() => undefined);
  }

  private async call(
    upstream: OrgUpstream,
    method: "GET" | "POST" | "DELETE",
    path: string,
    payload?: unknown,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<Response> {
    const target = `${orgApiPrefix}${path}`;
    const body = payload === undefined ? "" : JSON.stringify(payload);
    let response: Response;
    try {
      response = await this.fetchImpl(`${upstream.base}${target}`, {
        method,
        headers: {
          ...deviceHeaders(upstream.sign(method, target, body)),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body } : {}),
        redirect: "error",
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs)])
          : AbortSignal.timeout(options.timeoutMs ?? this.timeoutMs),
      });
    } catch {
      throw new CompanyUnavailable(503);
    }
    if (await revokedAnswer(response)) {
      this.cached = null;
      this.onRevoked();
    }
    return response;
  }

  private current(): OrgUpstream | null {
    const upstream = this.upstream();
    if (!upstream || (this.cached && this.cached.base !== upstream.base)) this.cached = null;
    return upstream;
  }

  async me(): Promise<MyCompany | null> {
    const upstream = this.current();
    if (!upstream) return null;
    if (this.cached && this.now() - this.cached.at < this.freshMs) return this.cached.company;
    this.pending ??= this.fetchMe(upstream).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async fetchMe(upstream: OrgUpstream): Promise<MyCompany | null> {
    try {
      const response = await this.call(upstream, "GET", "/me");
      if (!response.ok) throw new CompanyUnavailable(response.status);
      const company = MyCompany.parse(await response.json());
      this.cached = { company, at: this.now(), base: upstream.base };
      return company;
    } catch {
      return this.cached?.base === upstream.base ? this.cached.company : null;
    }
  }

  place(): string | null {
    return this.current()?.base ?? null;
  }

  async uploadChats(body: z.input<typeof CompanyChatUploadBody>): Promise<void> {
    await this.upload("/engine/chats", body);
  }

  async uploadIncognito(body: z.input<typeof CompanyIncognitoUploadBody>): Promise<void> {
    await this.upload("/engine/incognito", body);
  }

  private async upload(path: string, body: unknown): Promise<void> {
    const upstream = this.current();
    if (!upstream) throw new CompanyUnavailable(404);
    const response = await this.call(upstream, "POST", path, body);
    await response.body?.cancel();
    if (!response.ok) throw new CompanyUnavailable(response.status);
  }

  forget(): void {
    this.cached = null;
  }

  async skill(id: string): Promise<CompanySkillBody | null> {
    const upstream = this.current();
    if (!upstream) return null;
    const response = await this.call(upstream, "GET", `/me/skills/${encodeURIComponent(id)}`);
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const parsed = CompanySkillBody.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data : null;
  }

  async skillFile(id: string, sha256: string): Promise<Uint8Array | null> {
    const upstream = this.current();
    if (!upstream || !CompanySkillFileDigest.safeParse(sha256).success) return null;
    const response = await this.call(upstream, "GET", `/me/skills/${encodeURIComponent(id)}/files/${sha256}`);
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (!response.ok || declared > maxSkillFileBytes) {
      await response.body?.cancel();
      return null;
    }
    const buffer = await response.arrayBuffer().catch(() => null);
    return buffer && buffer.byteLength <= maxSkillFileBytes ? new Uint8Array(buffer) : null;
  }

  async fonts(): Promise<CompanyFont[]> {
    const upstream = this.current();
    if (!upstream) return [];
    const response = await this.call(upstream, "GET", "/me/fonts");
    if (!response.ok) {
      await response.body?.cancel();
      return [];
    }
    const parsed = MyCompanyFonts.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.fonts : [];
  }

  async agentInputFile(id: string): Promise<Uint8Array | null> {
    const upstream = this.current();
    if (!upstream || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) return null;
    const response = await this.call(upstream, "GET", `${agentInputFilesPath}/${id}`, undefined, {
      timeoutMs: managedTimeoutMs,
    });
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (!response.ok || declared > maxAgentInputFileBytes) {
      await response.body?.cancel();
      return null;
    }
    const buffer = await response.arrayBuffer().catch(() => null);
    return buffer && buffer.byteLength <= maxAgentInputFileBytes ? new Uint8Array(buffer) : null;
  }

  async agentVoiceToken(instructions: string): Promise<string> {
    const upstream = this.current();
    if (!upstream) throw new AgentVoiceError("not_allowed");
    const response = await this.call(upstream, "POST", agentVoiceTokenPath, { instructions }).catch(() => null);
    if (!response) throw new AgentVoiceError("unknown");
    if (!response.ok) {
      await response.body?.cancel();
      throw new AgentVoiceError(response.status === 403 ? "not_allowed" : "unknown");
    }
    const parsed = AgentVoiceToken.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new AgentVoiceError("unknown");
    return parsed.data.token;
  }

  async keepPhoneWidget(body: KeepPhoneWidgetBody): Promise<PhoneWidget> {
    const upstream = this.current();
    if (!upstream) throw new CompanyUnavailable(503);
    const response = await this.call(upstream, "POST", myPhoneWidgetsPath, body);
    const answer: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const code = CompanyErrorCode.safeParse((answer as { error?: unknown } | null)?.error);
      throw new CompanyUnavailable(response.status, code.success ? code.data : null);
    }
    const parsed = PhoneWidget.safeParse(answer);
    if (!parsed.success) throw new CompanyUnavailable(502);
    return parsed.data;
  }

  async uploadAgentOutputFile(
    turnId: string,
    file: { name: string; mime: string; bytes: Uint8Array },
  ): Promise<TurnFile> {
    const upstream = this.current();
    if (!upstream) throw new CompanyUnavailable(503);
    const response = await this.call(
      upstream,
      "POST",
      agentInputFilesPath,
      { turnId, name: file.name.slice(0, 200), mime: file.mime, data: Buffer.from(file.bytes).toString("base64") },
      { timeoutMs: managedTimeoutMs },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new CompanyUnavailable(response.status);
    }
    return TurnFile.parse(await response.json());
  }

  async managedTools(id: string): Promise<ManagedConnectorLiveTool[] | null> {
    const upstream = this.current();
    if (!upstream) return null;
    const response = await this.call(
      upstream,
      "GET",
      `/engine/managed-connectors/${encodeURIComponent(id)}/tools`,
      undefined,
      { timeoutMs: managedTimeoutMs },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const parsed = ManagedConnectorLiveTools.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.tools : null;
  }

  async widgetToolReads(id: string, tool: string): Promise<boolean> {
    const upstream = this.current();
    if (!upstream) return false;
    const response = await this.call(
      upstream,
      "GET",
      `/engine/managed-connectors/${encodeURIComponent(id)}/widget-tools/${encodeURIComponent(tool)}`,
      undefined,
      { timeoutMs: managedTimeoutMs },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const parsed = ManagedConnectorWidgetTool.safeParse(await response.json().catch(() => undefined));
    return parsed.success && parsed.data.reads;
  }

  async managedOAuthToken(id: string, form: Record<string, string>): Promise<Response> {
    const upstream = this.current();
    if (!upstream) return Response.json({ error: "temporarily_unavailable" }, { status: 503 });
    const response = await this.call(
      upstream,
      "POST",
      `/engine/managed-connectors/${encodeURIComponent(id)}/oauth/token`,
      form,
      { timeoutMs: managedTimeoutMs },
    );
    const text = await response.text().catch(() => "");
    return new Response(text || JSON.stringify({ error: "temporarily_unavailable" }), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  async readManaged(id: string, uri: string, signal: AbortSignal): Promise<unknown[] | null> {
    const upstream = this.current();
    if (!upstream) return null;
    const response = await this.call(
      upstream,
      "POST",
      `/engine/managed-connectors/${encodeURIComponent(id)}/resources/read`,
      { uri },
      { timeoutMs: managedTimeoutMs, signal },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const parsed = ManagedConnectorResourceResult.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data.contents : null;
  }

  async callManaged(
    id: string,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ManagedConnectorCallResult> {
    const upstream = this.current();
    if (!upstream) return { output: "The company service is not reachable.", isError: true };
    const response = await this.call(
      upstream,
      "POST",
      `/engine/managed-connectors/${encodeURIComponent(id)}/call`,
      { tool, arguments: args },
      { timeoutMs: managedTimeoutMs, signal },
    );
    if (response.status === 403) {
      await response.body?.cancel();
      return { output: "The company does not allow this tool.", isError: true };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { output: "The company connector did not answer.", isError: true };
    }
    const parsed = ManagedConnectorCallResult.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data : { output: "The company connector did not answer.", isError: true };
  }

  async decisions(body: DecisionsBody, signal?: AbortSignal): Promise<DecisionsResult> {
    const upstream = this.current();
    if (!upstream) throw new CompanyUnavailable(404);
    const response = await this.call(upstream, "POST", "/engine/decisions", body, {
      timeoutMs: decisionsTimeoutMs,
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new CompanyUnavailable(response.status);
    }
    const parsed = DecisionsResult.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw new CompanyUnavailable(502);
    return parsed.data;
  }

  async proxyToken(body: z.input<typeof ProxyTokenBody>): Promise<ProxyToken> {
    const upstream = this.current();
    if (!upstream) throw new CompanyUnavailable(404);
    const response = await this.call(upstream, "POST", "/engine/proxy-tokens", body);
    if (response.status !== 201) {
      const revoked = await revokedAnswer(response);
      await response.body?.cancel();
      throw new CompanyUnavailable(response.status, revoked ? deviceRevoked : null);
    }
    const parsed = ProxyToken.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw new CompanyUnavailable(502);
    return parsed.data;
  }

  async identityTokens(): Promise<WorkloadIdentityTokens | "refused" | null> {
    const upstream = this.current();
    if (!upstream) return null;
    const response = await this.call(upstream, "POST", workloadIdentityTokensPath, undefined, {
      timeoutMs: identityTimeoutMs,
    });
    if (response.status === 403 || response.status === 404) {
      await response.body?.cancel();
      return "refused";
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const parsed = WorkloadIdentityTokens.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data : null;
  }

  async revokeToken(id: string): Promise<void> {
    const upstream = this.current();
    if (!upstream) return;
    const response = await this.call(upstream, "DELETE", `/engine/proxy-tokens/${encodeURIComponent(id)}`);
    await response.body?.cancel();
  }
}
