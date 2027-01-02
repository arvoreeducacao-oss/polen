import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GatewayConfigError, loadGatewayConfig, takeGatewaySecrets } from "./config.ts";

const base = {
  POLEN_PUBLIC_ORIGIN: "https://polen.example.com/",
  POLEN_ALLOWED_DOMAINS: "Northwind.example.com, staff.northwind.example.com",
  POLEN_OIDC_CLIENT_ID: "moss-northwind",
  POLEN_STATIC_COMPUTER_URL: "http://127.0.0.1:4510",
  POLEN_STATIC_COMPUTER_NAME: "moss-ada",
};

describe("gateway configuration", () => {
  it("reads the public origin, the allowed domains and Google as the default issuer", () => {
    const config = loadGatewayConfig(base);
    expect(config).toMatchObject({
      publicOrigin: "https://polen.example.com",
      secure: true,
      allowedDomains: ["northwind.example.com", "staff.northwind.example.com"],
      oidc: {
        issuer: "https://accounts.google.com",
        clientId: "moss-northwind",
        requireHostedDomain: true,
        pictureHosts: ["lh3.googleusercontent.com"],
      },
      sessionSeconds: 168 * 3600,
      port: 8080,
    });
  });

  it("takes profile photos from the hosts it is told, from none when told none, and refuses a bad host", () => {
    expect(
      loadGatewayConfig({
        ...base,
        POLEN_OIDC_PICTURE_HOSTS: "Photos.Northwind.example.com, lh3.googleusercontent.com",
      }).oidc.pictureHosts,
    ).toEqual(["photos.northwind.example.com", "lh3.googleusercontent.com"]);
    expect(loadGatewayConfig({ ...base, POLEN_OIDC_PICTURE_HOSTS: "" }).oidc.pictureHosts).toEqual([]);
    expect(() => loadGatewayConfig({ ...base, POLEN_OIDC_PICTURE_HOSTS: "https://photos.example.com" })).toThrow(
      GatewayConfigError,
    );
  });

  it("answers files without the person's computer unless told not to", () => {
    expect(loadGatewayConfig(base).directFiles).toBe(true);
    expect(loadGatewayConfig({ ...base, POLEN_GATEWAY_FILES_DIRECT: "false" }).directFiles).toBe(false);
    expect(() => loadGatewayConfig({ ...base, POLEN_GATEWAY_FILES_DIRECT: "maybe" })).toThrow(GatewayConfigError);
  });

  it("knows the phone app by its user agent only when told", () => {
    expect(loadGatewayConfig(base).phoneAppUserAgent).toBeNull();
    expect(loadGatewayConfig({ ...base, POLEN_PHONE_APP_USER_AGENT: " NorthwindApp/ " }).phoneAppUserAgent).toBe(
      "NorthwindApp/",
    );
  });

  it("turns push on only with a public key and a contact subject", () => {
    expect(loadGatewayConfig(base).push).toBeNull();
    const publicKey = `B${"k".repeat(86)}`;
    expect(
      loadGatewayConfig({
        ...base,
        POLEN_VAPID_PUBLIC_KEY: publicKey,
        POLEN_VAPID_SUBJECT: "mailto:it@northwind.example.com",
      }).push,
    ).toEqual({ publicKey, subject: "mailto:it@northwind.example.com" });
    expect(() => loadGatewayConfig({ ...base, POLEN_VAPID_SUBJECT: "not a contact" })).toThrow(GatewayConfigError);
  });

  it("knows where the Drive and the organization service are only when told", () => {
    expect(loadGatewayConfig(base).services).toEqual({ drive: null, org: null });
    expect(
      loadGatewayConfig({
        ...base,
        POLEN_GATEWAY_DRIVE_URL: "http://moss-drive.moss.svc:8090/drive",
        POLEN_GATEWAY_ORG_URL: "http://moss-org.moss.svc:8091",
      }).services,
    ).toEqual({ drive: "http://moss-drive.moss.svc:8090", org: "http://moss-org.moss.svc:8091" });
    expect(() => loadGatewayConfig({ ...base, POLEN_GATEWAY_ORG_URL: "ftp://moss-org" })).toThrow(GatewayConfigError);
  });

  it("starts computers with Docker on a closed network unless a profile opens one", () => {
    const docker = {
      ...base,
      POLEN_COMPUTERS: "docker",
      POLEN_DOCKER_COMPUTER_IMAGE: "registry.example.com/northwind/moss-computer:0.1.0",
      POLEN_DOCKER_WORKBENCH_IMAGE: "moss-workbench:local",
      POLEN_DOCKER_NETWORK: "moss-computers",
      POLEN_DOCKER_GATEWAY_URL: "http://gateway:8080/",
      POLEN_GATEWAY_ORG_URL: "http://org:8091",
    };
    expect(loadGatewayConfig(docker).computers).toEqual({
      kind: "docker",
      socketPath: "/var/run/docker.sock",
      stateDir: "/var/lib/polen-gateway",
      optionsPath: "/etc/polen/computer-options.json",
      idleSeconds: 30 * 60,
      settings: {
        computerImage: "registry.example.com/northwind/moss-computer:0.1.0",
        workbenchImage: "moss-workbench:local",
        port: 4310,
        publicOrigin: "https://polen.example.com",
        gatewayUrl: "http://gateway:8080",
        driveUrl: null,
        orgUrl: "http://org:8091",
        githubClientId: null,
        internalHosts: null,
        network: "moss-computers",
        profiles: {},
        defaultProfile: null,
        engineMemoryBytes: 2048 * 1024 * 1024,
        workbenchMemoryBytes: 4096 * 1024 * 1024,
        workbenchPids: 2048,
      },
    });
    const opened = loadGatewayConfig({
      ...docker,
      POLEN_DOCKER_NETWORK_PROFILES: JSON.stringify({ internet: ["moss-egress"], vault: ["moss-vault"] }),
      POLEN_DOCKER_DEFAULT_NETWORK_PROFILE: "internet",
    }).computers;
    expect(opened.kind === "docker" && opened.settings.profiles).toEqual({
      internet: ["moss-egress"],
      vault: ["moss-vault"],
    });
    expect(opened.kind === "docker" && opened.settings.defaultProfile).toBe("internet");
  });

  it("refuses a Docker setup that is incomplete or opens the closed network", () => {
    const docker = {
      ...base,
      POLEN_COMPUTERS: "docker",
      POLEN_DOCKER_COMPUTER_IMAGE: "moss-computer:local",
      POLEN_DOCKER_WORKBENCH_IMAGE: "moss-workbench:local",
      POLEN_DOCKER_NETWORK: "moss-computers",
      POLEN_DOCKER_GATEWAY_URL: "http://gateway:8080",
    };
    expect(() => loadGatewayConfig({ ...docker, POLEN_DOCKER_NETWORK: undefined })).toThrow("POLEN_DOCKER_NETWORK");
    expect(() => loadGatewayConfig({ ...docker, POLEN_DOCKER_COMPUTER_IMAGE: "Not An Image" })).toThrow(
      GatewayConfigError,
    );
    expect(() => loadGatewayConfig({ ...docker, POLEN_DOCKER_NETWORK_PROFILES: "{" })).toThrow(
      "POLEN_DOCKER_NETWORK_PROFILES",
    );
    expect(() =>
      loadGatewayConfig({ ...docker, POLEN_DOCKER_NETWORK_PROFILES: JSON.stringify({ wide: ["moss-computers"] }) }),
    ).toThrow("POLEN_DOCKER_NETWORK_PROFILES");
    expect(() => loadGatewayConfig({ ...docker, POLEN_DOCKER_DEFAULT_NETWORK_PROFILE: "internet" })).toThrow(
      "POLEN_DOCKER_DEFAULT_NETWORK_PROFILE",
    );
    expect(() => loadGatewayConfig({ ...docker, POLEN_DOCKER_SOCKET: "docker.sock" })).toThrow(GatewayConfigError);
  });

  it("runs every person on their own local computer only from a local address", () => {
    const people = [
      { email: "Ada@northwind.example.com", sub: "1001", name: "moss-ada", url: "http://127.0.0.1:4601" },
      { email: "grace@northwind.example.com", name: "moss-grace", url: "http://127.0.0.1:4602", displayName: "Grace" },
    ];
    const local = {
      ...base,
      POLEN_PUBLIC_ORIGIN: "http://127.0.0.1:8080",
      POLEN_OIDC_ISSUER: "http://127.0.0.1:8099",
      POLEN_COMPUTERS: "local",
      POLEN_LOCAL_COMPUTERS: JSON.stringify(people),
    };
    expect(loadGatewayConfig(local).computers).toEqual({ kind: "local", people });
    expect(() => loadGatewayConfig({ ...local, POLEN_PUBLIC_ORIGIN: "https://polen.example.com" })).toThrow(
      GatewayConfigError,
    );
    expect(() => loadGatewayConfig({ ...local, POLEN_PUBLIC_ORIGIN: "https://localhost:8443" })).toThrow(
      GatewayConfigError,
    );
    const { POLEN_OIDC_ISSUER: _issuer, ...withGoogle } = local;
    expect(() => loadGatewayConfig(withGoogle)).toThrow(GatewayConfigError);
    expect(() => loadGatewayConfig({ ...local, POLEN_OIDC_ISSUER: "https://login.northwind.example.com" })).toThrow(
      GatewayConfigError,
    );
    expect(() => loadGatewayConfig({ ...local, POLEN_LOCAL_COMPUTERS: "not json" })).toThrow(GatewayConfigError);
    expect(() =>
      loadGatewayConfig({
        ...local,
        POLEN_LOCAL_COMPUTERS: JSON.stringify([people[0], { ...people[1], name: "moss-ada" }]),
      }),
    ).toThrow(GatewayConfigError);
    expect(() =>
      loadGatewayConfig({
        ...local,
        POLEN_LOCAL_COMPUTERS: JSON.stringify([{ ...people[0], url: "file:///etc/passwd" }]),
      }),
    ).toThrow(GatewayConfigError);
  });

  it("refuses a bad domain list or a missing computer", () => {
    expect(() => loadGatewayConfig({ ...base, POLEN_ALLOWED_DOMAINS: "not a domain" })).toThrow(GatewayConfigError);
    expect(() => loadGatewayConfig({ ...base, POLEN_ALLOWED_DOMAINS: " , " })).toThrow(GatewayConfigError);
    expect(() => loadGatewayConfig({ ...base, POLEN_STATIC_COMPUTER_URL: undefined })).toThrow(GatewayConfigError);
  });

  it("takes the secrets out of the environment and checks the key sizes", () => {
    const env: NodeJS.ProcessEnv = {
      POLEN_OIDC_CLIENT_SECRET: "northwind-secret",
      POLEN_GATEWAY_SESSION_KEY: randomBytes(32).toString("base64"),
      POLEN_IDENTITY_MASTER_KEY: randomBytes(32).toString("base64"),
    };
    env.POLEN_VAPID_PRIVATE_KEY = "p".repeat(43);
    env.POLEN_DRIVE_MASTER_KEY = randomBytes(32).toString("base64");
    env.POLEN_ORG_MASTER_KEY = randomBytes(32).toString("base64");
    const secrets = takeGatewaySecrets(env);
    expect(secrets.sessionKey).toHaveLength(32);
    expect(secrets.vapidPrivateKey).toBe("p".repeat(43));
    expect(secrets.driveMasterKey).toHaveLength(32);
    expect(secrets.orgMasterKey).toHaveLength(32);
    expect(env).toEqual({});
    expect(
      takeGatewaySecrets({
        POLEN_OIDC_CLIENT_SECRET: "northwind-secret",
        POLEN_GATEWAY_SESSION_KEY: randomBytes(32).toString("base64"),
        POLEN_IDENTITY_MASTER_KEY: randomBytes(32).toString("base64"),
      }).driveMasterKey,
    ).toBeNull();
    expect(() => takeGatewaySecrets({})).toThrow(GatewayConfigError);
    expect(() =>
      takeGatewaySecrets({
        POLEN_OIDC_CLIENT_SECRET: "northwind-secret",
        POLEN_GATEWAY_SESSION_KEY: "c2hvcnQ=",
        POLEN_IDENTITY_MASTER_KEY: randomBytes(32).toString("base64"),
      }),
    ).toThrow(GatewayConfigError);
  });
});
