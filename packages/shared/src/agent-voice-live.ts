import { z } from "zod";
import { agentVoiceFunctionNames, agentVoiceModel, type AgentVoiceErrorCode } from "./agent-voice.ts";

export class AgentVoiceError extends Error {
  readonly code: AgentVoiceErrorCode;
  constructor(code: AgentVoiceErrorCode) {
    super(code);
    this.code = code;
  }
}

export type LiveFunction = {
  name: string;
  description: string;
  behavior?: "BLOCKING" | "NON_BLOCKING";
  parameters: Record<string, unknown>;
};

export type LiveSetup = {
  model: string;
  instructions: string;
  functions: LiveFunction[];
};

export type LiveTokenMinter = (input: { apiKey: string; setup: LiveSetup }) => Promise<string>;

const liveTokenUrl = "https://generativelanguage.googleapis.com/v1alpha/auth_tokens";
const sessionStartWindowMs = 60_000;
const sessionLifetimeMs = 30 * 60_000;

const TokenResponse = z.object({ name: z.string().min(1) });

function invalidKey(body: string): boolean {
  return body.includes("API_KEY_INVALID") || body.includes("API key not valid");
}

export function liveSetupMessage(setup: LiveSetup): Record<string, unknown> {
  return {
    model: `models/${setup.model}`,
    generationConfig: { responseModalities: ["AUDIO"] },
    systemInstruction: { parts: [{ text: setup.instructions }] },
    tools: [{ functionDeclarations: setup.functions }],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
  };
}

export function geminiLiveTokens(options: { fetch?: typeof fetch; now?: () => number } = {}): LiveTokenMinter {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return async ({ apiKey, setup }) => {
    const at = now();
    const response = await send(liveTokenUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(at + sessionLifetimeMs).toISOString(),
        newSessionExpireTime: new Date(at + sessionStartWindowMs).toISOString(),
        bidiGenerateContentSetup: liveSetupMessage(setup),
      }),
    }).catch(() => null);
    if (!response) throw new AgentVoiceError("unknown");
    if (response.status === 401 || response.status === 403) throw new AgentVoiceError("auth");
    if (response.status === 400 && invalidKey(await response.text().catch(() => ""))) {
      throw new AgentVoiceError("auth");
    }
    if (response.status === 400 || response.status === 404) throw new AgentVoiceError("unavailable");
    if (!response.ok) throw new AgentVoiceError("unknown");
    const parsed = TokenResponse.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new AgentVoiceError("unknown");
    return parsed.data.name;
  };
}

export const agentVoiceFunctions: LiveFunction[] = [
  {
    name: agentVoiceFunctionNames.ask,
    description:
      "Pass what the person said to their agent, which knows their work, memory, subjects and connectors and can act. Use it for every question or request about their work, their day, their messages or anything to do. Pass their words as they said them.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: { request: { type: "STRING", description: "What the person asked, in their own words." } },
      required: ["request"],
    },
  },
  {
    name: agentVoiceFunctionNames.answerApproval,
    description:
      "Answer one approval card from the agent. With ok, the first call asks you to read the card back; the second call, after the person says yes, lets it go. Pass always true only when the card can be allowed for good and the person chose that.",
    behavior: "NON_BLOCKING",
    parameters: {
      type: "OBJECT",
      properties: {
        id: { type: "STRING", description: "The card id." },
        reaction: { type: "STRING", enum: ["ok", "no", "later"] },
        always: {
          type: "BOOLEAN",
          description: "With ok: allow this for good, so the card is not asked again.",
        },
      },
      required: ["id", "reaction"],
    },
  },
  {
    name: agentVoiceFunctionNames.end,
    description: "End the voice conversation after you said goodbye, when the person is done.",
    parameters: { type: "OBJECT", properties: {} },
  },
];

export function agentVoiceSetup(instructions: string): LiveSetup {
  return { model: agentVoiceModel, instructions, functions: agentVoiceFunctions };
}
