import type { IncomingMessage, ServerResponse } from "node:http";
import { ComputerSchedule, computerSchedulePath } from "@polen/shared";
import type { Computers } from "./computers.ts";
import { computerRequestReader, parseJson } from "./internal.ts";

export function createScheduleRoute(options: {
  identityMasterKey: Buffer;
  computers: Computers;
  json: (response: ServerResponse, status: number, body: unknown) => void;
}): (request: IncomingMessage, response: ServerResponse, url: URL) => Promise<boolean> {
  const readSigned = computerRequestReader(options.identityMasterKey);
  return async (request, response, url) => {
    if (url.pathname !== computerSchedulePath) return false;
    if (request.method !== "POST") {
      options.json(response, 405, { error: "method_not_allowed" });
      return true;
    }
    const signed = await readSigned(request, url);
    if (!signed.ok) {
      options.json(response, signed.status, { error: signed.error });
      return true;
    }
    const schedule = parseJson(signed.body, ComputerSchedule);
    if (!schedule) {
      options.json(response, 400, { error: "invalid_body" });
      return true;
    }
    options.computers.report(signed.computer, schedule);
    options.json(response, 202, { ok: true });
    return true;
  };
}
