import type { ApprovalDecision, ApprovalMessage, PermissionMode } from "@polen/shared";
import { translate, type MessageKey } from "@polen/shared/i18n";
import type { ApprovalService } from "../../approvals/service.ts";
import type { CommandConsent } from "../../workspace-host/index.ts";
import {
  classifyCommand,
  decide,
  shellPublishing,
  type GateDecision,
  type GateRequest,
  type ShellPublishing,
  type StandingGrant,
} from "./policy.ts";
import { brand } from "@polen/shared/brand";

export type ApprovalTopic =
  "command" | "file_write" | "network" | "web_search" | "dev_server" | "commit" | "push" | "pull_request";

const topicKeys: Record<ApprovalTopic, MessageKey> = {
  command: "code.approval.command",
  file_write: "code.approval.file_write",
  network: "code.approval.network",
  web_search: "code.approval.webSearch",
  dev_server: "code.approval.devServer",
  commit: "code.approval.commit",
  push: "code.approval.push",
  pull_request: "code.approval.pullRequest",
};

export function approvalWording(topic: ApprovalTopic): { title: string; message: ApprovalMessage } {
  const key = topicKeys[topic];
  return { title: translate("en", key), message: { key, params: {} } };
}

export function standingWording(grants: StandingGrant[]): { title: string; message: ApprovalMessage } {
  const site = grants.find((grant) => grant.startsWith("site:"))?.slice("site:".length);
  if (site) {
    const params = { site };
    return { title: translate("en", "code.approval.site", params), message: { key: "code.approval.site", params } };
  }
  const key: MessageKey =
    grants.includes("packages") && grants.includes("code")
      ? "code.approval.packagesAndCode"
      : grants.includes("packages")
        ? "code.approval.packages"
        : "code.approval.code";
  return { title: translate("en", key), message: { key, params: {} } };
}

export type StandingGrants = {
  list: () => Promise<StandingGrant[]>;
  add: (grants: StandingGrant[], conversationId: string) => Promise<void>;
};

const noStandingGrants: StandingGrants = { list: async () => [], add: async () => undefined };

export type GateAsk = {
  conversationId: string;
  permissionMode: PermissionMode;
  request: GateRequest;
  topic: ApprovalTopic;
  detail: string;
  source: string;
  signal?: AbortSignal;
};

export const shellPublishingRefusals: Record<ShellPublishing, string> = {
  git_push: `${brand.name} does not run git push from the shell. To push this session's branch, use the git_push tool (it can appear as mcp__polen__git_push); to push a branch of a repository cloned into a subfolder, call git_push with its directory. ${brand.name} asks the person to approve the push. Never force-push and never push to the base branch.`,
  pull_request: `${brand.name} does not open pull requests from the shell. Use the open_pull_request tool (it can appear as mcp__polen__open_pull_request), with directory set for a repository cloned into a subfolder; ${brand.name} asks the person to approve it.`,
};

export type GateVerdict = {
  allowed: boolean;
  decision: ApprovalDecision | "policy" | "allow_everything";
  refusal?: string;
};

export function gateConsent(verdict: GateVerdict): CommandConsent {
  return verdict.decision === "policy" || verdict.decision === "allow_everything" ? "mode" : "person";
}

type GateApprovals = Pick<ApprovalService, "request" | "companyRequires">;

export type DeletesInOwnFolder = (conversationId: string) => Promise<boolean>;

export function deletesOnlyInside(command: string): boolean {
  const { risk, outside } = classifyCommand(command);
  return risk === "delete" && !outside;
}

export class CodeGate {
  private readonly approvals: GateApprovals;
  private readonly grants: StandingGrants;
  private readonly deletesInOwnFolder: DeletesInOwnFolder;

  constructor(
    approvals: GateApprovals,
    grants: StandingGrants = noStandingGrants,
    deletesInOwnFolder: DeletesInOwnFolder = async () => false,
  ) {
    this.approvals = approvals;
    this.grants = grants;
    this.deletesInOwnFolder = deletesInOwnFolder;
  }

  requiresCommandApproval(): Promise<boolean> {
    return this.approvals.companyRequires("runCommands");
  }

  async authorize(ask: GateAsk): Promise<GateVerdict> {
    const publishing = ask.request.type === "command" ? shellPublishing(ask.request.command) : null;
    if (publishing) return { allowed: false, decision: "policy", refusal: shellPublishingRefusals[publishing] };
    const command = ask.request.type === "command" ? ask.request.command : null;
    const companyAsks = command !== null && (await this.requiresCommandApproval());
    if (
      command !== null &&
      !companyAsks &&
      deletesOnlyInside(command) &&
      (await this.deletesInOwnFolder(ask.conversationId).catch(() => false))
    ) {
      return { allowed: true, decision: "policy" };
    }
    const saved = new Set(command !== null ? await this.grants.list().catch(() => []) : []);
    const verdict: GateDecision = companyAsks
      ? { action: "ask", kind: "command", scopeKey: command }
      : decide(ask.permissionMode, ask.request, (grant) => saved.has(grant));
    if (verdict.action === "allow") return { allowed: true, decision: "policy" };
    const grants = verdict.grants;
    const allowedBy = { allowEverything: false };
    const decision = await this.approvals.request(
      {
        conversationId: ask.conversationId,
        messageId: null,
        kind: verdict.kind,
        ...(grants ? standingWording(grants) : approvalWording(ask.topic)),
        detail: ask.detail,
        source: ask.source,
        scopeKey: verdict.scopeKey,
        label: ask.detail.slice(0, 300),
        ...(companyAsks ? { company: "ask" as const } : {}),
        ...(grants
          ? { person: null, remember: () => this.grants.add(grants, ask.conversationId).catch(() => undefined) }
          : {}),
        onAllowEverything: () => {
          allowedBy.allowEverything = true;
        },
      },
      ask.signal,
    );
    if (allowedBy.allowEverything && decision !== "deny") return { allowed: true, decision: "allow_everything" };
    return { allowed: decision !== "deny", decision };
  }
}
