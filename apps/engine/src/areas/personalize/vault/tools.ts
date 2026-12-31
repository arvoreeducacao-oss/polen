import { z } from "zod";
import { brand } from "@polen/shared/brand";
import { SecretName, requestSecretToolName } from "@polen/shared";
import type { PromptContributor } from "../../../chat/chat-service.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { secretOutcomeText, type SecretPrompts } from "./prompts.ts";
import type { SecretVault } from "./vault.ts";

const RequestSecretInput = z.object({
  name: SecretName,
  label: z.string().trim().min(1).max(80),
  reason: z.string().trim().min(1).max(200),
  url: z.string().trim().max(2000).optional(),
  refused: z.boolean().optional(),
});

const maxNamesInPrompt = 60;

export function requestSecretTool(prompts: SecretPrompts): ToolHandler {
  return {
    definition: {
      name: requestSecretToolName,
      description:
        "Ask the person for a password, API key or token and keep it in the vault of this computer. The person types it in a card in the chat and you never see the value: you get back only its name. Commands you run then get it as an environment variable with that name, and a connector setting written as ${NAME} gets it too. Use this whenever you need a secret, instead of asking the person to paste it in the chat. It waits until the person saves it, declines or 10 minutes pass.",
      inputSchema: {
        properties: {
          name: {
            type: "string",
            description:
              "The environment variable name, in capital letters, digits and underscores, such as NORTHWIND_CRM_KEY.",
          },
          label: {
            type: "string",
            description:
              "What the secret is, in the person's language, such as Northwind CRM API key. Up to 80 characters.",
          },
          reason: {
            type: "string",
            description: "One short sentence, in the person's language, on what you will do with it.",
          },
          url: {
            type: "string",
            description: "Optional http or https address of the page where the person creates this key.",
          },
          refused: {
            type: "boolean",
            description:
              "Set to true when the service refused the key already in the vault, so the person replaces it.",
          },
        },
        required: ["name", "label", "reason"],
      },
    },
    run: async (raw, context) => {
      const parsed = RequestSecretInput.safeParse(raw);
      if (!parsed.success) {
        return {
          output: `Invalid input: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
          isError: true,
        };
      }
      const outcome = await prompts.ask({
        conversationId: context.conversationId,
        name: parsed.data.name,
        label: parsed.data.label,
        reason: parsed.data.reason,
        url: parsed.data.url ?? null,
        refused: parsed.data.refused === true,
        signal: context.signal,
      });
      return {
        output: secretOutcomeText(outcome, parsed.data.name),
        isError: outcome !== "saved" && outcome !== "already_saved",
      };
    },
  };
}

export function vaultInstructions(names: string[]): string {
  const listed = names.slice(0, maxNamesInPrompt);
  const kept =
    listed.length > 0
      ? ` The vault of this computer holds: ${listed.join(", ")}. Commands you run get each one as an environment variable with that name.`
      : "";
  return `When you need a password, API key or token, call ${requestSecretToolName} instead of asking the person to paste it in the chat, and never print a secret's value. Text like [hidden secret …] stands for a value ${brand.name} hid before it reached you: you cannot read it, so never ask for it again in the chat. When a message of the person has one with a # id, they pasted a key: tell them to keep it with the "save to vault" button under their message, suggest an environment variable name for it, and use it by that name afterwards.${kept}`;
}

export function vaultContributor(options: { vault: SecretVault; prompts: SecretPrompts }): PromptContributor {
  const tool = requestSecretTool(options.prompts);
  return async () => ({ instructions: [vaultInstructions(options.vault.names())], tools: [tool] });
}
