import { z } from "zod";

export const phoneAppPath = "/gateway/phone-app";

export const PhoneAppStatus = z.object({ phoneApp: z.boolean() });
export type PhoneAppStatus = z.infer<typeof PhoneAppStatus>;
