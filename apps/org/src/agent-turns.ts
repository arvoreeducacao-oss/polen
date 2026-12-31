import {
  gatewayAgentTurnsPath,
  type AgentComputerSpec,
  type AgentPrincipal,
  type AgentTurnStart,
  type GatewayAgentTurnBody,
} from "@polen/shared";
import { postGatewayTurn, type GatewayTurnAnswer, type GatewayTurnClient } from "./slack/gateway-turns.ts";

export interface AgentTurns {
  start(agent: AgentPrincipal, turn: AgentTurnStart, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer>;
  status(agent: AgentPrincipal, requestId: string, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer>;
  stop(agent: AgentPrincipal, requestId: string, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer>;
}

export class GatewayAgentTurns implements AgentTurns {
  private readonly client: GatewayTurnClient;

  constructor(client: GatewayTurnClient) {
    this.client = client;
  }

  start(agent: AgentPrincipal, turn: AgentTurnStart, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer> {
    return this.call({ op: "start", agent, turn, ...(computer ? { computer } : {}) });
  }

  status(agent: AgentPrincipal, requestId: string, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer> {
    return this.call({ op: "status", agent, requestId, ...(computer ? { computer } : {}) });
  }

  stop(agent: AgentPrincipal, requestId: string, computer?: AgentComputerSpec): Promise<GatewayTurnAnswer> {
    return this.call({ op: "stop", agent, requestId, ...(computer ? { computer } : {}) });
  }

  private call(request: GatewayAgentTurnBody): Promise<GatewayTurnAnswer> {
    return postGatewayTurn(this.client, gatewayAgentTurnsPath, request);
  }
}
