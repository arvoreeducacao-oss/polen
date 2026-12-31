import { z } from "zod";
import { DriveId, DriveItemKind, DriveRole, maxDriveTitleLength } from "./drive.ts";
import { OrgInstant } from "./org.ts";

export const emailNotificationTopics = ["shared", "comments", "spend", "devices"] as const;
export const EmailNotificationTopic = z.enum(emailNotificationTopics);
export type EmailNotificationTopic = z.infer<typeof EmailNotificationTopic>;

export const mailLocales = ["en", "pt-BR"] as const;
export const MailLocale = z.enum(mailLocales);
export type MailLocale = z.infer<typeof MailLocale>;

export const EmailNotificationChoices = z
  .object({
    shared: z.boolean(),
    comments: z.boolean(),
    spend: z.boolean(),
    devices: z.boolean(),
  })
  .strict();
export type EmailNotificationChoices = z.infer<typeof EmailNotificationChoices>;

export const defaultEmailNotificationChoices: EmailNotificationChoices = {
  shared: true,
  comments: true,
  spend: true,
  devices: true,
};

export const MyEmailNotifications = z.object({
  email: z.email(),
  available: z.boolean(),
  choices: EmailNotificationChoices,
  locale: MailLocale.nullable(),
});
export type MyEmailNotifications = z.infer<typeof MyEmailNotifications>;

export const EmailNotificationsUpdate = EmailNotificationChoices.partial()
  .extend({ locale: MailLocale.optional() })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
export type EmailNotificationsUpdate = z.infer<typeof EmailNotificationsUpdate>;

const NotificationEmail = z.email().max(320);

export const NotificationActor = z.object({
  email: NotificationEmail,
  name: z.string().trim().min(1).max(200).nullable(),
});
export type NotificationActor = z.infer<typeof NotificationActor>;

export const NotifiedDriveItem = z.object({
  id: DriveId,
  title: z.string().max(maxDriveTitleLength),
  kind: DriveItemKind,
});
export type NotifiedDriveItem = z.infer<typeof NotifiedDriveItem>;

export const maxNotificationRecipients = 200;

export const DriveSharedNotification = z
  .object({
    kind: z.literal("drive_shared"),
    actor: NotificationActor,
    item: NotifiedDriveItem,
    role: DriveRole,
    recipients: z.array(NotificationEmail).min(1).max(maxNotificationRecipients),
  })
  .strict();

export const CommentNotificationReason = z.enum(["mention", "reply"]);
export type CommentNotificationReason = z.infer<typeof CommentNotificationReason>;

export const DriveCommentNotification = z
  .object({
    kind: z.literal("drive_comment"),
    actor: NotificationActor,
    item: NotifiedDriveItem,
    commentId: DriveId,
    recipients: z
      .array(z.object({ email: NotificationEmail, reason: CommentNotificationReason }).strict())
      .min(1)
      .max(50),
  })
  .strict();

export const maxDocumentMentionNotices = 20;

export const DriveMentionNotification = z
  .object({
    kind: z.literal("drive_mention"),
    actor: NotificationActor,
    item: NotifiedDriveItem,
    version: z.number().int().positive(),
    recipients: z.array(NotificationEmail).min(1).max(maxDocumentMentionNotices),
  })
  .strict();

export const maxAccessRequestNotices = 50;

export const DriveAccessRequestedNotification = z
  .object({
    kind: z.literal("drive_access_requested"),
    actor: NotificationActor,
    item: NotifiedDriveItem,
    role: DriveRole,
    recipients: z.array(NotificationEmail).min(1).max(maxAccessRequestNotices),
  })
  .strict();

export const LinkedDeviceKind = z.enum(["desktop", "phone", "browser"]);
export type LinkedDeviceKind = z.infer<typeof LinkedDeviceKind>;

export const DeviceLinkedNotification = z
  .object({
    kind: z.literal("device_linked"),
    email: NotificationEmail,
    device: z
      .object({
        id: z.string().regex(/^[A-Za-z0-9_:.-]{1,200}$/),
        kind: LinkedDeviceKind,
        name: z.string().trim().max(120),
      })
      .strict(),
    at: OrgInstant,
  })
  .strict();

export const computerNoticeEvents = ["approval_waiting", "task_finished", "task_failed", "agent_called"] as const;
export const ComputerNoticeEvent = z.enum(computerNoticeEvents);
export type ComputerNoticeEvent = z.infer<typeof ComputerNoticeEvent>;

export const maxNoticeAboutChars = 180;
export const NoticeComputer = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/);
export const ComputerNoticePath = z
  .string()
  .max(500)
  .regex(/^\/(?!\/)[^\s\\]*$/);

export const ComputerNotification = z
  .object({
    kind: z.literal("computer_notice"),
    computer: NoticeComputer,
    event: ComputerNoticeEvent,
    reference: z.string().regex(/^[a-z0-9_]{1,80}$/),
    path: ComputerNoticePath,
    about: z.string().trim().max(maxNoticeAboutChars).optional(),
    callBack: ComputerNoticePath.optional(),
  })
  .strict();
export type ComputerNotification = z.infer<typeof ComputerNotification>;

export const ServiceNotification = z.discriminatedUnion("kind", [
  DriveSharedNotification,
  DriveCommentNotification,
  DriveMentionNotification,
  DriveAccessRequestedNotification,
  DeviceLinkedNotification,
  ComputerNotification,
]);
export type ServiceNotification = z.infer<typeof ServiceNotification>;
export type MailedNotification = Exclude<ServiceNotification, ComputerNotification>;

export const notificationTopicOf = {
  drive_shared: "shared",
  drive_comment: "comments",
  drive_mention: "comments",
  drive_access_requested: "shared",
  device_linked: "devices",
  spend_warning: "spend",
  spend_reached: "spend",
} as const satisfies Record<string, EmailNotificationTopic>;

export const notificationsPath = "/org/internal/notifications";
