import { afterEach, describe, expect, it } from "vitest";
import { deriveOrgKey } from "@polen/identity";
import { deriveDesktopOrgKey, deviceHeaders, signDeviceCall } from "@polen/identity/device";
import { CompanyEventPage, MyCompany } from "@polen/shared";
import { openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const desktop = { kind: "desktop", computer: "moss-iara", id: "dev_abcdefghijklmnop" } as const;

function desktopCall(
  org: TestOrg,
  method: string,
  path: string,
  payload?: unknown,
  key = deriveDesktopOrgKey(org.master, desktop),
) {
  const body = payload === undefined ? "" : JSON.stringify(payload);
  const target = `/org/api${path}`;
  return org.request(target, {
    method,
    ...(body ? { body } : {}),
    headers: {
      "content-type": "application/json",
      ...deviceHeaders(signDeviceCall({ key, device: desktop, method, target, body })),
    },
  });
}

describe("a desktop signed again by the gateway", () => {
  it("acts as the person who owns its computer, and the audit names the desktop", async () => {
    const org = await openTestOrg({ people: ["iara", "davi"], fixedAdmins: ["iara"] });
    orgs.push(org);
    const me = await desktopCall(org, "GET", "/me");
    expect(me.status).toBe(200);
    expect(MyCompany.parse(await me.json()).person.email).toBe("iara@northwind.example.com");

    expect((await desktopCall(org, "POST", "/admin/groups", { name: "Sales" })).status).toBe(201);
    const events = CompanyEventPage.parse(await (await desktopCall(org, "GET", "/admin/audit/events")).json());
    expect(events.events[0]).toMatchObject({
      action: "group_created",
      from: { kind: "desktop" },
    });
  });

  it("is refused with its computer's key or another desktop's key", async () => {
    const org = await openTestOrg({ people: ["iara", "davi"] });
    orgs.push(org);
    expect((await desktopCall(org, "GET", "/me", undefined, deriveOrgKey(org.master, "moss-iara"))).status).toBe(401);
    const otherDesktop = { ...desktop, id: "dev_fedcba9876543210" } as const;
    expect(
      (await desktopCall(org, "GET", "/me", undefined, deriveDesktopOrgKey(org.master, otherDesktop))).status,
    ).toBe(401);
  });
});
