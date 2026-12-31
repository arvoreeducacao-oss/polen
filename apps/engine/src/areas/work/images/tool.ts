import { z } from "zod";
import { ImageSize, estimateImageCostUsd, mediaModelById } from "@polen/shared";
import type { ApprovalService } from "../../../approvals/service.ts";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import type { ArtifactRepository } from "../artifacts/repository.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";
import { ImageGenerationError } from "./providers.ts";
import type { ImageService } from "./service.ts";
import { brand } from "@polen/shared/brand";

const CreateImageInput = z.object({
  prompt: z
    .string()
    .trim()
    .min(3)
    .max(4000)
    .describe("A full description of the image: subject, style, composition, colors, text to show."),
  size: ImageSize.optional().describe("square, portrait or landscape. Square when not said."),
  artifact_id: z
    .string()
    .optional()
    .describe("To change an image made earlier in this chat, its artifact id; the result becomes a new version."),
});

export function imageTool(options: {
  images: ImageService;
  approvals: ApprovalService;
  artifacts: ArtifactRepository;
  chats: ChatRepository;
}): ToolHandler {
  const { images, approvals, artifacts, chats } = options;
  return {
    definition: toolDefinition(
      "create_image",
      `Create an image with the image model connected to ${brand.name}. The person approves each image because it is paid. The image opens next to the chat as an artifact.`,
      CreateImageInput,
    ),
    run: async (input, context) => {
      const parsed = parseToolInput(CreateImageInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const [connection] = await images.available();
      if (!connection) return { output: "No image model is connected.", isError: true };
      const size = parsed.data.size ?? "square";
      if (parsed.data.artifact_id) {
        const previous = await artifacts.get(parsed.data.artifact_id);
        if (!previous || previous.conversationId !== context.conversationId || previous.kind !== "image") {
          return { output: `No image ${parsed.data.artifact_id} in this conversation.`, isError: true };
        }
      }
      const cost = `$${estimateImageCostUsd(connection.defaultModel, size).toFixed(2)}`;
      const model = mediaModelById(connection.defaultModel)?.label ?? connection.defaultModel;
      const decision = await approvals.request(
        {
          conversationId: context.conversationId,
          messageId: null,
          kind: "tool",
          title: `Create an image with ${model}, about ${cost}`,
          message: { key: "work.image.approval", params: { model, cost } },
          detail: parsed.data.prompt,
          source: connection.label,
          scopeKey: `create_image:${connection.connectionId}`,
          label: model,
        },
        context.signal,
      );
      if (decision === "deny") {
        return { output: "The person did not approve this image. Ask what to change.", isError: true };
      }
      try {
        const image = await images.generate({
          connectionId: connection.connectionId,
          prompt: parsed.data.prompt,
          size,
          model: connection.defaultModel,
          signal: context.signal,
          conversationId: context.conversationId,
        });
        const conversation = await chats.getConversation(context.conversationId);
        const artifact = await images.saveAsArtifact({
          image,
          prompt: parsed.data.prompt,
          conversationId: context.conversationId,
          projectId: conversation?.projectId ?? null,
          artifactId: parsed.data.artifact_id,
        });
        return {
          output: JSON.stringify({
            artifactId: artifact.id,
            version: artifact.latestVersion,
            title: artifact.title,
            kind: "image",
            message: "The image is ready and shown to the person. Describe it in one sentence.",
          }),
          isError: false,
          parts: [
            {
              type: "artifact",
              artifactId: artifact.id,
              version: artifact.latestVersion,
              title: artifact.title,
              kind: "image",
            },
          ],
        };
      } catch (error) {
        const code = error instanceof ImageGenerationError ? error.code : "unknown";
        const reasons = {
          auth: "The image provider refused the key.",
          refused: "The image provider declined this prompt. Suggest a different description.",
          unavailable: "This image model is not available on the connected key.",
          unknown:
            error instanceof ImageGenerationError && error.message !== error.code
              ? `The image could not be made. ${error.message}`
              : "The image could not be made.",
        };
        return { output: reasons[code], isError: true };
      }
    },
  };
}
