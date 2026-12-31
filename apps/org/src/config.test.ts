import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  OrgConfigError,
  loadOrgConfig,
  takeGeminiLiveKey,
  takeLangfuseSecretKey,
  takeOrgMasterKey,
  takeSmtpPassword,
  colmeiaSettings,
} from "./config.ts";
import { monthStartAfter } from "./month.ts";

const base = {
  POLEN_ORG_DATABASE_URL: "postgres://org@db.example.com/moss_org",
  POLEN_ALLOWED_DOMAINS: "northwind.example.com, Example.com",
  POLEN_ORG_GATEWAY_URL: "http://moss-gateway.moss.svc/",
};

describe("organization service configuration", () => {
  it("reads the database, domains, gateway and fixed admins", () => {
    const config = loadOrgConfig({ ...base, POLEN_ORG_ADMINS: "Davi@northwind.example.com, iara@example.com" });
    expect(config).toMatchObject({
      port: 8091,
      allowedDomains: ["northwind.example.com", "example.com"],
      gatewayUrl: "http://moss-gateway.moss.svc",
      fixedAdmins: ["davi@northwind.example.com", "iara@example.com"],
      companyName: "northwind.example.com",
    });
    expect(loadOrgConfig({ ...base, POLEN_ORG_COMPANY_NAME: "Northwind" }).companyName).toBe("Northwind");
  });

  it("reads the agent computer choices the chart lists, and the identity keys port", () => {
    expect(loadOrgConfig(base)).toMatchObject({
      keysPort: null,
      computerChoices: { images: [], networkProfiles: [], defaultDiskGi: null, maxDiskGi: 500 },
    });
    const config = loadOrgConfig({
      ...base,
      POLEN_ORG_KEYS_PORT: "8093",
      POLEN_ORG_AGENT_IMAGES: "requests, reports",
      POLEN_ORG_NETWORK_PROFILES: "reports-db",
      POLEN_ORG_AGENT_DISK: "1Ti",
      POLEN_ORG_AGENT_MAX_DISK_GI: "1500",
    });
    expect(config.keysPort).toBe(8093);
    expect(config.computerChoices).toEqual({
      images: ["requests", "reports"],
      networkProfiles: ["reports-db"],
      defaultDiskGi: 1024,
      maxDiskGi: 1500,
    });
    expect(loadOrgConfig({ ...base, POLEN_ORG_AGENT_DISK: "20Gi" }).computerChoices.defaultDiskGi).toBe(20);
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_AGENT_IMAGES: "Registry.example.com/agent" })).toThrow(
      OrgConfigError,
    );
  });

  it("signs in to the database with RDS IAM only when asked", () => {
    expect(loadOrgConfig(base).databaseIamAuth).toBe(false);
    expect(loadOrgConfig({ ...base, POLEN_ORG_DATABASE_IAM_AUTH: "true" }).databaseIamAuth).toBe(true);
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_DATABASE_IAM_AUTH: "yes" })).toThrow(OrgConfigError);
  });

  it("hands desktops a public proxy address over https, or plain http only on this machine", () => {
    expect(loadOrgConfig({ ...base, POLEN_ORG_PUBLIC_URL: "https://polen.northwind.example.com/x" }).publicUrl).toBe(
      "https://polen.northwind.example.com",
    );
    expect(loadOrgConfig({ ...base, POLEN_ORG_PUBLIC_URL: "http://127.0.0.1:8080" }).publicUrl).toBe(
      "http://127.0.0.1:8080",
    );
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_PUBLIC_URL: "http://polen.northwind.example.com" })).toThrow(
      OrgConfigError,
    );
    expect(loadOrgConfig(base).publicUrl).toBeNull();
  });

  it("sends phone notices only with an address, a token file and a public address to open", () => {
    expect(loadOrgConfig(base).phoneNotices).toBeNull();
    expect(loadOrgConfig({ ...base, POLEN_ORG_PHONE_NOTICES_URL: "" }).phoneNotices).toBeNull();
    const notices = {
      ...base,
      POLEN_ORG_PUBLIC_URL: "https://polen.northwind.example.com",
      POLEN_ORG_PHONE_NOTICES_URL: "http://notices.northwind.svc:3001/",
      POLEN_ORG_PHONE_NOTICES_TOKEN_FILE: "/var/run/secrets/polen/phone-notices/token",
    };
    expect(loadOrgConfig(notices).phoneNotices).toEqual({
      url: "http://notices.northwind.svc:3001",
      tokenFile: "/var/run/secrets/polen/phone-notices/token",
      publicUrl: "https://polen.northwind.example.com",
      appName: null,
    });
    expect(loadOrgConfig({ ...notices, POLEN_ORG_PHONE_APP_NAME: " Compass " }).phoneNotices?.appName).toBe("Compass");
    expect(() => loadOrgConfig({ ...notices, POLEN_ORG_PHONE_NOTICES_TOKEN_FILE: undefined })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...notices, POLEN_ORG_PUBLIC_URL: undefined })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...notices, POLEN_ORG_PHONE_NOTICES_URL: "ftp://notices" })).toThrow(OrgConfigError);
  });

  it("reserves a domain for company agents that no person of the company signs in with", () => {
    expect(loadOrgConfig(base).agentsDomain).toBeNull();
    expect(loadOrgConfig({ ...base, POLEN_ORG_AGENTS_DOMAIN: " Agents.Northwind.example.com " }).agentsDomain).toBe(
      "agents.northwind.example.com",
    );
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_AGENTS_DOMAIN: "northwind.example.com" })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_AGENTS_DOMAIN: "not a domain" })).toThrow(OrgConfigError);
  });

  it("refuses admins outside the company's domains and a missing database", () => {
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_ADMINS: "mallory@elsewhere.example.org" })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_ADMINS: "not an email" })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_DATABASE_URL: "mysql://db" })).toThrow(OrgConfigError);
  });

  it("leaves e-mail off until an SMTP host is set, and then needs a sender and the public address", () => {
    expect(loadOrgConfig(base).mail).toBeNull();
    expect(loadOrgConfig({ ...base, POLEN_ORG_SMTP_HOST: "" }).mail).toBeNull();
    const smtp = {
      ...base,
      POLEN_ORG_PUBLIC_URL: "https://polen.northwind.example.com",
      POLEN_ORG_SMTP_HOST: "smtp.northwind.example.com",
      POLEN_ORG_SMTP_USER: "apikey",
      POLEN_ORG_MAIL_FROM: "Polen@Northwind.example.com",
    };
    expect(loadOrgConfig(smtp).mail).toEqual({
      host: "smtp.northwind.example.com",
      port: 587,
      security: "starttls",
      user: "apikey",
      from: "polen@northwind.example.com",
      locale: "en",
    });
    expect(loadOrgConfig({ ...smtp, POLEN_ORG_SMTP_PORT: "465", POLEN_ORG_MAIL_LANGUAGE: "pt-BR" }).mail).toMatchObject(
      {
        port: 465,
        security: "implicit",
        locale: "pt-BR",
      },
    );
    expect(() => loadOrgConfig({ ...smtp, POLEN_ORG_MAIL_FROM: undefined })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...smtp, POLEN_ORG_PUBLIC_URL: undefined })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...smtp, POLEN_ORG_SMTP_HOST: "smtp.example.com\r\nX" })).toThrow(OrgConfigError);
    expect(() => loadOrgConfig({ ...smtp, POLEN_ORG_SMTP_TLS: "none" })).toThrow(OrgConfigError);
  });

  it("takes the SMTP password out of the environment", () => {
    const env: NodeJS.ProcessEnv = { POLEN_ORG_SMTP_PASSWORD: "northwind-test-password" };
    expect(takeSmtpPassword(env)).toBe("northwind-test-password");
    expect(env).toEqual({});
    expect(takeSmtpPassword({})).toBeNull();
  });

  it("leaves feature flags off until both the PostHog address and project key are set", () => {
    expect(loadOrgConfig(base).featureFlags).toBeNull();
    expect(loadOrgConfig({ ...base, POLEN_ORG_POSTHOG_URL: "", POLEN_ORG_POSTHOG_KEY: "" }).featureFlags).toBeNull();
    expect(
      loadOrgConfig({
        ...base,
        POLEN_ORG_POSTHOG_URL: "https://flags.northwind.example.com/some/path",
        POLEN_ORG_POSTHOG_KEY: " phc_northwind ",
      }).featureFlags,
    ).toEqual({ url: "https://flags.northwind.example.com", projectKey: "phc_northwind" });
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_POSTHOG_URL: "https://flags.northwind.example.com" })).toThrow(
      OrgConfigError,
    );
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_POSTHOG_KEY: "phc_northwind" })).toThrow(OrgConfigError);
  });

  it("leaves Langfuse off until both its address and public key are set", () => {
    expect(loadOrgConfig(base).langfuse).toBeNull();
    expect(
      loadOrgConfig({ ...base, POLEN_ORG_LANGFUSE_URL: "", POLEN_ORG_LANGFUSE_PUBLIC_KEY: "" }).langfuse,
    ).toBeNull();
    expect(
      loadOrgConfig({
        ...base,
        POLEN_ORG_LANGFUSE_URL: "https://traces.northwind.example.com/some/path",
        POLEN_ORG_LANGFUSE_PUBLIC_KEY: " pk-lf-northwind ",
      }).langfuse,
    ).toEqual({ url: "https://traces.northwind.example.com", publicKey: "pk-lf-northwind" });
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_LANGFUSE_URL: "https://traces.northwind.example.com" })).toThrow(
      OrgConfigError,
    );
    expect(() => loadOrgConfig({ ...base, POLEN_ORG_LANGFUSE_PUBLIC_KEY: "pk-lf-northwind" })).toThrow(OrgConfigError);
    expect(() =>
      loadOrgConfig({
        ...base,
        POLEN_ORG_LANGFUSE_URL: "http://traces.northwind.example.com",
        POLEN_ORG_LANGFUSE_PUBLIC_KEY: "pk-lf-northwind",
      }),
    ).toThrow(OrgConfigError);
  });

  it("takes the Langfuse secret key out of the environment", () => {
    const secret = ["sk", "lf", "northwind"].join("-");
    const env: NodeJS.ProcessEnv = { POLEN_ORG_LANGFUSE_SECRET_KEY: secret };
    expect(takeLangfuseSecretKey(env)).toBe(secret);
    expect(env).toEqual({});
    expect(takeLangfuseSecretKey({})).toBeNull();
  });

  it("takes the Gemini Live key out of the environment", () => {
    const secret = ["live", "northwind"].join("-");
    const env: NodeJS.ProcessEnv = { POLEN_ORG_GEMINI_LIVE_KEY: ` ${secret} ` };
    expect(takeGeminiLiveKey(env)).toBe(secret);
    expect(env).toEqual({});
    expect(takeGeminiLiveKey({ POLEN_ORG_GEMINI_LIVE_KEY: " " })).toBeNull();
  });

  it("takes the master key out of the environment", () => {
    const env: NodeJS.ProcessEnv = { POLEN_ORG_MASTER_KEY: randomBytes(32).toString("base64") };
    expect(takeOrgMasterKey(env)).toHaveLength(32);
    expect(env).toEqual({});
    expect(() => takeOrgMasterKey({})).toThrow(OrgConfigError);
    expect(() => takeOrgMasterKey({ POLEN_ORG_MASTER_KEY: "c2hvcnQ=" })).toThrow(OrgConfigError);
  });
});

describe("the monthly reset", () => {
  it("is the 1st at midnight in the company's time zone", () => {
    expect(monthStartAfter(Date.parse("2026-11-25T15:00:00Z"), "UTC").toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(monthStartAfter(Date.parse("2026-12-31T23:30:00Z"), "UTC").toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(monthStartAfter(Date.parse("2026-11-25T15:00:00Z"), "America/Sao_Paulo").toISOString()).toBe(
      "2026-12-01T03:00:00.000Z",
    );
    expect(monthStartAfter(Date.parse("2026-12-01T02:00:00Z"), "America/Sao_Paulo").toISOString()).toBe(
      "2026-12-01T03:00:00.000Z",
    );
    expect(monthStartAfter(Date.parse("2026-10-20T12:00:00Z"), "Europe/Berlin").toISOString()).toBe(
      "2026-10-31T23:00:00.000Z",
    );
    expect(monthStartAfter(Date.parse("2026-03-10T12:00:00Z"), "Europe/Berlin").toISOString()).toBe(
      "2026-03-31T22:00:00.000Z",
    );
  });
});

describe("the Colmeia settings", () => {
  it("takes the directory key out of the environment and keeps the group prefix", () => {
    const env: NodeJS.ProcessEnv = { COLMEIA_DIRECTORY_KEY: " push-key " };
    expect(colmeiaSettings({ groupPrefix: "Area: " }, env)).toEqual({
      directoryKey: "push-key",
      groupPrefix: "Area: ",
    });
    expect(Object.keys(env)).toEqual([]);
    expect(colmeiaSettings({ groupPrefix: "" }, {})).toEqual({ directoryKey: null, groupPrefix: "" });
  });
});
