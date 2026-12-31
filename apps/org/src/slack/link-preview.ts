import {
  maxSlackPreviewPathSegments,
  type DriveItemStatus,
  type DriveSlackAccessAnswer,
  type MailLocale,
} from "@polen/shared";
import { translate, type MessageKey } from "@polen/shared/i18n";
import { slackLink, slackPlain } from "./text.ts";

const statusNames: Record<DriveItemStatus, MessageKey> = {
  draft: "drive.status.draft",
  "in-review": "drive.status.inReview",
  decided: "drive.status.decided",
  delivered: "drive.status.delivered",
  closed: "drive.status.closed",
};

const pathSeparator = " · ";

export type FoundAccessAnswer = Extract<DriveSlackAccessAnswer, { found: true }>;

function contextBlock(text: string) {
  return { type: "context", elements: [{ type: "mrkdwn", text }] };
}

export type PreviewPicture = { fileId: string } | { url: string };

function pictureBlock(picture: PreviewPicture, title: string) {
  const alt_text = Array.from(title).slice(0, 200).join("");
  return "fileId" in picture
    ? { type: "image", slack_file: { id: picture.fileId }, alt_text }
    : { type: "image", image_url: picture.url, alt_text };
}

export function linkPreviewBlocks(options: {
  answer: FoundAccessAnswer;
  url: string;
  locale: MailLocale;
  everyoneCanOpen: boolean;
  picture?: PreviewPicture | null;
}): unknown[] {
  const { answer, url, locale } = options;
  const full = options.everyoneCanOpen && answer.everyoneCanOpen === true;
  const path = full ? (answer.path ?? []).slice(-maxSlackPreviewPathSegments) : [];
  const summary = full ? answer.summary?.trim() : undefined;
  const picture =
    full && options.picture && ("fileId" in options.picture || options.picture.url.startsWith("https://"))
      ? options.picture
      : null;
  const heading = `*${slackLink(url, answer.title)}*`;
  return [
    ...(path.length > 0 ? [contextBlock(path.map(slackPlain).join(pathSeparator))] : []),
    { type: "section", text: { type: "mrkdwn", text: summary ? `${heading}\n${slackPlain(summary)}` : heading } },
    ...(picture ? [pictureBlock(picture, answer.title)] : []),
    ...(answer.status
      ? [
          contextBlock(
            translate(locale, "slack.link.preview.status", { status: translate(locale, statusNames[answer.status]) }),
          ),
        ]
      : []),
  ];
}
