import type { ArtifactSummary } from "@polen/shared";
import { useMemo, useState, type ReactNode } from "react";
import { useDriveComments, useDriveItem, useDriveLink, useDriveStatus } from "../../../drive/api.ts";
import { threadsOf } from "../../../drive/comment-threads.ts";
import { useArtifactEdit } from "../../../drive/edit-in-polen.tsx";
import { VideoCommentsContext, videoThreads, type VideoComments } from "./video-comments.ts";

export function ArtifactVideoComments({ artifact, children }: { artifact: ArtifactSummary; children: ReactNode }) {
  const status = useDriveStatus();
  const { ready, edit } = useArtifactEdit(artifact);
  const link = useDriveLink("artifact", artifact.id, ready && edit.isFetched && !edit.data, true);
  const itemId = edit.data?.itemId ?? link.data?.itemId;
  const item = useDriveItem(itemId);
  const comments = useDriveComments(itemId ?? "", itemId !== undefined);
  const [focus, setFocus] = useState<{ commentId: string | null; request: number }>({ commentId: null, request: 0 });
  const listed = comments.data?.comments;
  const threads = useMemo(() => videoThreads(threadsOf(listed ?? []), focus.commentId), [listed, focus.commentId]);
  const me = status.data?.state === "ready" ? status.data.person : null;
  const value: VideoComments | null =
    me && item.data && comments.data
      ? {
          item: item.data,
          me,
          threads,
          focused: focus.commentId,
          focusRequest: focus.request,
          canComment: comments.data.canComment,
          cardHere: true,
          onFocus: (commentId) => setFocus((current) => ({ commentId, request: current.request + 1 })),
        }
      : null;
  return <VideoCommentsContext.Provider value={value}>{children}</VideoCommentsContext.Provider>;
}
