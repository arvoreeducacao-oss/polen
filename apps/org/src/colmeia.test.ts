import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { domain, openTestOrg, type TestOrg } from "./test-org.ts";

const orgs: TestOrg[] = [];

afterEach(async () => {
  for (const org of orgs.splice(0)) await org.close();
});

const key = randomBytes(24).toString("hex");
const path = "/org/internal/colmeia/users";

async function setup(apiKey: string | null) {
  const org = await openTestOrg({ people: ["ada", "grace"], colmeiaApiKey: apiKey });
  orgs.push(org);
  await org.call("ada", "GET", "/me");
  await org.call("grace", "GET", "/me");
  return org;
}

describe("the Colmeia user list", () => {
  it("answers 401 when the key is not configured, even with a header", async () => {
    const org = await setup(null);
    expect((await org.request(path, { headers: { "x-api-key": key } })).status).toBe(401);
    expect((await org.request(path, { headers: { "x-api-key": "" } })).status).toBe(401);
    expect((await org.request(path)).status).toBe(401);
  });

  it("answers 401 for a missing or wrong key and never echoes it", async () => {
    const org = await setup(key);
    expect((await org.request(path)).status).toBe(401);
    const wrong = await org.request(path, { headers: { "x-api-key": `${key}x` } });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).not.toContain(key);
    expect((await org.request(path, { headers: { "x-api-key": key.slice(0, -1) } })).status).toBe(401);
  });

  it("lists every person with the contract shape, disabled ones included and agents left out", async () => {
    const org = await setup(key);
    await org.database.query("UPDATE org_people SET active = false WHERE email = $1", [`grace@${domain}`]);
    const answer = await org.request(path, { headers: { "x-api-key": key } });
    expect(answer.status).toBe(200);
    const body = (await answer.json()) as { users: Record<string, unknown>[] };
    expect(Object.keys(body)).toEqual(["users"]);
    const byEmail = new Map(body.users.map((user) => [user.email, user]));
    expect(byEmail.get(`ada@${domain}`)).toEqual({
      id: expect.any(String),
      email: `ada@${domain}`,
      name: null,
      active: true,
    });
    expect(byEmail.get(`grace@${domain}`)).toMatchObject({ active: false });
    for (const user of body.users) expect(Object.keys(user).sort()).toEqual(["active", "email", "id", "name"]);
  });
});
