import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
  McpAppDetail,
  McpAppResourceReadResult,
  McpAppToolCallResult,
  type ArtifactPreviewTheme,
  type McpAppToolCallBody,
} from "@polen/shared";
import { request } from "../../lib/api.ts";

const json = (body: unknown) => JSON.stringify(body);
const WithdrawnEnvelope = z.object({ withdrawn: z.boolean() });

export const mcpAppsApi = {
  detail: async (id: string, theme: ArtifactPreviewTheme) =>
    McpAppDetail.parse(await request(`/api/mcp-apps/${encodeURIComponent(id)}?theme=${theme}`)),
  callTool: async (id: string, body: McpAppToolCallBody) =>
    McpAppToolCallResult.parse(
      await request(`/api/mcp-apps/${encodeURIComponent(id)}/tools/call`, { method: "POST", body: json(body) }),
    ),
  readResource: async (id: string, uri: string) =>
    McpAppResourceReadResult.parse(
      await request(`/api/mcp-apps/${encodeURIComponent(id)}/resources/read`, {
        method: "POST",
        body: json({ uri }),
      }),
    ),
  withdrawApproval: async (id: string, approvalId: string) =>
    WithdrawnEnvelope.parse(
      await request(`/api/mcp-apps/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approvalId)}/withdraw`, {
        method: "POST",
        keepalive: true,
      }),
    ).withdrawn,
};

export function useMcpAppDetail(id: string, theme: ArtifactPreviewTheme) {
  return useQuery({
    queryKey: ["mcp-apps", id, theme],
    queryFn: () => mcpAppsApi.detail(id, theme),
    staleTime: 30 * 60 * 1000,
    retry: (count, error) => count < 2 && !(error instanceof Error && /404/.test(error.message)),
  });
}
