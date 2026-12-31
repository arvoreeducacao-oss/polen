import { AgentCallRinging, agentCallRingPath, type AgentCallRingBody } from "@polen/shared";
import { postToGateway, type GatewayPostOptions } from "./gateway-post.ts";

const ringTimeoutMs = 10_000;

export type AgentRinger = {
  ring: (call: Omit<Extract<AgentCallRingBody, { do: "ring" }>, "do">) => Promise<AgentCallRinging | null>;
  stop: (id: string) => Promise<void>;
};

export function gatewayAgentRinger(options: GatewayPostOptions): AgentRinger {
  const post = (body: AgentCallRingBody) => postToGateway(options, agentCallRingPath, body, ringTimeoutMs);
  return {
    ring: async (call) => {
      const response = await post({ do: "ring", ...call });
      return response.ok ? AgentCallRinging.parse(await response.json()) : null;
    },
    stop: async (id) => {
      await post({ do: "stop", id });
    },
  };
}
