import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import { requestTarget } from "@polen/identity";
import { deviceHeaderValue, type DeviceCallVerifier } from "@polen/identity/device";
import { DriveMeetingListRequest, driveMeetingListPath, driveMeetingSavePath } from "@polen/shared";
import { MeetingSaveRequest } from "./meeting-content.ts";
import { listMeetingFiles, saveMeetingFile, type MeetingFileDeps } from "./meeting-files.ts";

const maxMeetingRequestBytes = 2 * 1024 * 1024;

export function meetingRoutes(deps: MeetingFileDeps & { meetingCalls: DeviceCallVerifier }): Hono {
  const app = new Hono();
  const tooLarge = (c: Context) => c.json({ error: "invalid" }, 413);
  const limit = bodyLimit({ maxSize: maxMeetingRequestBytes, onError: tooLarge });

  const signed = async <T>(c: Context, schema: z.ZodType<T>): Promise<{ input: T } | { refused: Response }> => {
    const text = await c.req.text();
    const call = await deps.meetingCalls.verify({
      method: "POST",
      target: requestTarget(c.req.url),
      body: text,
      header: deviceHeaderValue((name) => c.req.header(name)),
    });
    if (!call.ok || call.claims.device.kind !== "service" || call.claims.device.name !== "meetings") {
      return { refused: c.json({ error: "signed_out" }, 401) };
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { refused: c.json({ error: "invalid" }, 400) };
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? { input: parsed.data } : { refused: c.json({ error: "invalid" }, 400) };
  };

  app.post(driveMeetingSavePath, limit, async (c) => {
    const call = await signed(c, MeetingSaveRequest);
    return "refused" in call ? call.refused : c.json(await saveMeetingFile(deps, call.input));
  });

  app.post(driveMeetingListPath, limit, async (c) => {
    const call = await signed(c, DriveMeetingListRequest);
    return "refused" in call ? call.refused : c.json({ files: await listMeetingFiles(deps, call.input) });
  });

  return app;
}
