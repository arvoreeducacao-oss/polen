import { z } from "zod";

export const computerSchedulePath = "/gateway/internal/schedule";

export const ComputerSchedule = z.object({
  nextRunAt: z.iso.datetime({ offset: true }).nullable(),
  busy: z.boolean(),
});
export type ComputerSchedule = z.infer<typeof ComputerSchedule>;

export const computerVersionPath = "/gateway/computer/version";
export const computerUpdatePath = "/gateway/computer/update";
export const computerChangePath = "/gateway/computer/change";

export const ComputerVersion = z.object({ outdated: z.boolean(), inPlace: z.boolean().default(false) });
export type ComputerVersion = z.infer<typeof ComputerVersion>;

export const ComputerChange = z.object({ changing: z.boolean() });
export type ComputerChange = z.infer<typeof ComputerChange>;
