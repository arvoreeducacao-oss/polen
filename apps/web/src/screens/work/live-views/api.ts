import { LiveViewArtifactResult, type LiveViewArtifactShape } from "@polen/shared";
import { request } from "../../../lib/api.ts";

export const liveViewsApi = {
  artifact: async (conversationId: string, messageId: string, viewId: string, shape: LiveViewArtifactShape) =>
    LiveViewArtifactResult.parse(
      await request(
        `/api/live-views/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/${encodeURIComponent(viewId)}/artifact`,
        { method: "POST", body: JSON.stringify({ shape }) },
      ),
    ),
};
