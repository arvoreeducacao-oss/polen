import { z } from "zod";
import {
  attachedImageNote,
  parseEditableContent,
  toolImage,
  toolImageNote,
  videoLimits,
  videoSoundProblems,
  videoSpec,
} from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { ArtifactRepository } from "../work/artifacts/repository.ts";
import type { VideoStudio } from "./video-studio.ts";
import { problemLines, secondsList } from "./video-tools.ts";

export const lookAtVideoToolName = "look_at_video";

export const lookAtVideoInstructions = `After create_video, and after an edit that changes how a scene looks or moves, call ${lookAtVideoToolName} with a moment in the middle and near the end of each scene, and one more in the middle of every big move of a scene drawn in code. Look at every picture as the viewer would: text cut or on top of something else, empty space, weak contrast, a photo cropped wrong, points or lines over the words, a jump from one scene to the next. When the note says that the picture jumps where a scene starts, the viewer sees a blink there: make that scene begin exactly as the one before ends, or give it a transition. When the note says that a draw stopped, its code failed there. Fix it with edit_video and look again before you say it is ready.`;

const Input = z.object({
  id: z.string().min(1),
  moments: z.array(z.number().min(0).max(videoLimits.totalSeconds)).min(1).max(9),
});

export function lookAtVideoTool(deps: {
  artifacts: Pick<ArtifactRepository, "get" | "version">;
  studio: Pick<VideoStudio, "look">;
}): ToolHandler {
  const refused = (output: string) => ({ output, isError: true });
  return {
    definition: {
      name: lookAtVideoToolName,
      description:
        "See a video you made with create_video: one picture with up to 9 moments of it, left to right and top to bottom, and a note on text cut by the edge and on scenes that do not join. The person does not see it.",
      inputSchema: {
        properties: {
          id: { type: "string", description: "The id of the video artifact." },
          moments: {
            type: "array",
            items: { type: "number" },
            description: "The moments to see, in seconds from the start of the whole video.",
          },
        },
        required: ["id", "moments"],
      },
    },
    run: async (raw, context) => {
      const input = Input.safeParse(raw);
      if (!input.success) return refused("Send the id of the video and one to nine moments in seconds.");
      const artifact = await deps.artifacts.get(input.data.id);
      if (!artifact || artifact.kind !== "video" || artifact.conversationId !== context.conversationId) {
        return refused(`There is no video ${input.data.id} in this conversation.`);
      }
      const current = await deps.artifacts.version(artifact.id, artifact.latestVersion);
      const video = current ? parseEditableContent(videoSpec, current.content) : null;
      if (!video?.ok) return refused(video?.message ?? "The current version is missing.");
      const seen = await deps.studio.look(video.content, input.data.moments, context.signal);
      if (typeof seen === "string") return refused(`The video could not be drawn: ${seen}`);
      const image = toolImage(seen.picture.toString("base64"));
      const said = `Version ${artifact.latestVersion}. Moments shown: ${secondsList(seen.moments)}.${problemLines([...seen.problems, ...videoSoundProblems(video.content)])}`;
      if (typeof image === "string") return refused(`${said}\n${toolImageNote(image)}`);
      return { output: `${said}\n${attachedImageNote}`, isError: false, images: [image] };
    },
  };
}
