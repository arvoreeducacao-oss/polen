import "../packages/shared/src/legacy-environment.ts";
import { execFileSync, spawn } from "node:child_process";
import { createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { connect } from "node:net";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brand } from "../packages/shared/src/brand.ts";

const scriptPath = fileURLToPath(import.meta.url);
const root = join(dirname(scriptPath), "..");
const companyDomain = "northwind.example.com";
const companyName = "Northwind";
const modelHost = "models.example.com";
const modelAddress = "203.0.113.10";
const modelReply = "Hello from the Northwind model on this machine.";
const signInClientId = "moss-local-cloud";
const promptTokens = 1200;
const fullAnswerTokens = 800;

if (process.env.POLEN_LOCAL_CLOUD_ROLE === "org-upstream") routeModelHostToThisMachine();
else await runLocalCloud();

function routeModelHostToThisMachine() {
  const target = new URL(process.env.POLEN_LOCAL_CLOUD_MODEL_URL ?? "");
  const dnsPromises = createRequire(import.meta.url)("node:dns/promises");
  const systemLookup = dnsPromises.lookup;
  dnsPromises.lookup = (host, options) => {
    if (host !== modelHost) return systemLookup(host, options);
    const entry = { address: modelAddress, family: 4 };
    return Promise.resolve(options?.all ? [entry] : entry);
  };
  syncBuiltinESMExports();
  const systemFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== modelHost) return systemFetch(input, init);
    const local = new URL(`${url.pathname}${url.search}`, target);
    if (!(input instanceof Request)) return systemFetch(local, init);
    return systemFetch(
      new Request(local, {
        method: input.method,
        headers: input.headers,
        body: input.body,
        duplex: "half",
        redirect: input.redirect,
        signal: input.signal,
      }),
      init,
    );
  };
}

async function runLocalCloud() {
  const home = resolve(process.env.POLEN_LOCAL_CLOUD_DIR ?? join(root, ".moss-local-cloud"));
  const basePort = Number(process.env.POLEN_LOCAL_CLOUD_PORT ?? "7400");
  const ports = {
    public: basePort,
    gateway: basePort + 1,
    org: basePort + 2,
    drive: basePort + 3,
    signIn: basePort + 4,
    model: basePort + 5,
    web: basePort + 6,
    postgres: basePort + 7,
    rooms: basePort + 8,
  };
  const people = readPeople(process.env.POLEN_LOCAL_CLOUD_PEOPLE ?? "ada,bruno", basePort + 10);
  const local = (port) => `http://127.0.0.1:${port}`;
  const publicOrigin = local(ports.public);
  const logs = join(home, "logs");
  mkdirSync(logs, { recursive: true });

  const busy = [];
  for (const port of [...Object.values(ports), ...people.map((person) => person.port)]) {
    if (await accepts(port)) busy.push(port);
  }
  if (busy.length > 0) {
    fail(
      `These ports are taken: ${busy.join(", ")}. Stop what uses them or set POLEN_LOCAL_CLOUD_PORT to another base.`,
    );
  }

  const keys = await prepareKeys(home, people);
  const children = [];
  const servers = [];
  const postgres = preparePostgres(home, ports.postgres, logs);
  let stopping = false;

  const stop = async (code) => {
    if (stopping) return;
    stopping = true;
    for (const { child } of children.toReversed()) child.kill("SIGTERM");
    for (const server of servers) server.close();
    await Promise.all(children.map(({ child }) => exited(child, 5_000)));
    postgres.stop();
    process.exit(code);
  };
  process.on("SIGINT", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));

  const launch = (name, command, args, cwd, env) => {
    const logPath = join(logs, `${name}.log`);
    const log = openSync(logPath, "a");
    const child = spawn(command, args, {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
      stdio: ["ignore", log, log],
    });
    children.push({ name, child });
    child.on("exit", (code, signal) => {
      setTimeout(() => {
        if (stopping) return;
        process.stderr.write(`${name} stopped (${signal ?? code}). Its log is ${logPath}\n`);
        void stop(1);
      }, 300);
    });
  };

  const ready = async (name, port) => {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (stopping) return;
      if (await accepts(port)) return;
      await new Promise((done) => setTimeout(done, 250));
    }
    process.stderr.write(`${name} did not open port ${port}. Its log is ${join(logs, `${name}.log`)}\n`);
    await stop(1);
  };

  try {
    postgres.start();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  servers.push(await listen(signInServer(local(ports.signIn), people), ports.signIn));
  servers.push(await listen(modelServer(), ports.model));
  servers.push(await listen(frontServer(ports.gateway, ports.web), ports.public));

  const database = (name) => `postgres://moss@127.0.0.1:${ports.postgres}/${name}`;
  const services = {
    gateway: local(ports.gateway),
    org: local(ports.org),
    drive: local(ports.drive),
    rooms: local(ports.rooms),
  };

  launch("org", process.execPath, ["--import", pathToFileURL(scriptPath).href, "src/main.ts"], join(root, "apps/org"), {
    POLEN_LOCAL_CLOUD_ROLE: "org-upstream",
    POLEN_LOCAL_CLOUD_MODEL_URL: local(ports.model),
    POLEN_ORG_HOST: "127.0.0.1",
    POLEN_ORG_PORT: String(ports.org),
    POLEN_ORG_DATABASE_URL: database("moss_org"),
    POLEN_ALLOWED_DOMAINS: companyDomain,
    POLEN_ORG_GATEWAY_URL: services.gateway,
    POLEN_ORG_ADMINS: people[0].email,
    POLEN_ORG_COMPANY_NAME: companyName,
    POLEN_ORG_INTERNAL_URL: services.org,
    POLEN_ORG_PUBLIC_URL: publicOrigin,
    POLEN_ORG_MASTER_KEY: keys.org,
    POLEN_ORG_SECRET_KEY: keys.orgSecret,
    POLEN_ORG_AGENTS_DOMAIN: `agents.${companyDomain}`,
  });
  const driveEnv = {
    POLEN_DRIVE_HOST: "127.0.0.1",
    POLEN_DRIVE_PORT: String(ports.drive),
    POLEN_DRIVE_DATABASE_URL: database("moss_drive"),
    POLEN_ALLOWED_DOMAINS: companyDomain,
    POLEN_DRIVE_GATEWAY_URL: services.gateway,
    POLEN_DRIVE_ORG_URL: services.org,
    POLEN_DRIVE_BLOB_DIR: join(home, "drive-blobs"),
    POLEN_DRIVE_MASTER_KEY: keys.drive,
    POLEN_DRIVE_ORG_KEY: keys.driveOrg,
    ...(localChromium() ? { POLEN_DRIVE_CHROMIUM: localChromium() } : {}),
  };
  launch("drive", process.execPath, ["src/main.ts"], join(root, "apps/drive"), driveEnv);
  launch("rooms", process.execPath, ["src/room-main.ts"], join(root, "apps/drive"), {
    ...driveEnv,
    POLEN_ROOMS_PORT: String(ports.rooms),
    ...(process.env.POLEN_ROOMS_VERSION_SECONDS
      ? { POLEN_ROOMS_VERSION_SECONDS: process.env.POLEN_ROOMS_VERSION_SECONDS }
      : {}),
  });
  for (const person of people) {
    const computer = keys.computers[person.computer];
    const place = join(home, "computers", person.computer);
    mkdirSync(join(place, "work"), { recursive: true });
    launch(person.computer, process.execPath, ["src/main.ts"], join(root, "apps/engine"), {
      POLEN_MODE: "server",
      POLEN_HOST: "127.0.0.1",
      POLEN_PORT: String(person.port),
      POLEN_DATA_DIR: join(place, "data"),
      POLEN_WORK_ROOT: join(place, "work"),
      POLEN_COMPUTER: person.computer,
      POLEN_OWNER: person.email,
      POLEN_PUBLIC_ORIGIN: publicOrigin,
      POLEN_GATEWAY_URL: services.gateway,
      POLEN_DRIVE_URL: services.drive,
      POLEN_DRIVE_ROOMS_URL: services.rooms,
      POLEN_ORG_URL: services.org,
      POLEN_IDENTITY_KEY: computer.identity,
      POLEN_DRIVE_KEY: computer.drive,
      POLEN_ORG_KEY: computer.org,
      POLEN_MASTER_KEY: computer.store,
    });
  }
  launch("gateway", process.execPath, ["src/main.ts"], join(root, "apps/gateway"), {
    POLEN_GATEWAY_HOST: "127.0.0.1",
    POLEN_GATEWAY_PORT: String(ports.gateway),
    POLEN_PUBLIC_ORIGIN: publicOrigin,
    POLEN_ALLOWED_DOMAINS: companyDomain,
    POLEN_OIDC_ISSUER: local(ports.signIn),
    POLEN_OIDC_CLIENT_ID: signInClientId,
    POLEN_OIDC_CLIENT_SECRET: keys.signInSecret,
    POLEN_OIDC_REQUIRE_HOSTED_DOMAIN: "false",
    POLEN_GATEWAY_SESSION_KEY: keys.session,
    POLEN_IDENTITY_MASTER_KEY: keys.identity,
    POLEN_DRIVE_MASTER_KEY: keys.drive,
    POLEN_ORG_MASTER_KEY: keys.org,
    POLEN_COMPUTERS: "local",
    POLEN_LOCAL_COMPUTERS: JSON.stringify(
      people.map((person) => ({
        email: person.email,
        sub: person.email,
        name: person.computer,
        url: local(person.port),
        displayName: person.displayName,
      })),
    ),
    POLEN_GATEWAY_DRIVE_URL: services.drive,
    POLEN_GATEWAY_ROOMS_URL: services.rooms,
    POLEN_GATEWAY_ORG_URL: services.org,
  });
  launch("web", "pnpm", ["--filter", "@polen/web", "exec", "vite", "--logLevel", "warn"], root, {
    POLEN_WEB_PORT: String(ports.web),
    POLEN_ENGINE_URL: services.gateway,
  });

  await ready("org", ports.org);
  await ready("drive", ports.drive);
  await ready("rooms", ports.rooms);
  for (const person of people) await ready(person.computer, person.port);
  await ready("gateway", ports.gateway);
  await ready("web", ports.web);
  if (stopping) return;

  const names = people
    .map((person, index) => `  ${person.displayName} <${person.email}>${index === 0 ? ", company admin" : ""}`)
    .join("\n");
  process.stdout.write(
    [
      `${brand.name} is running at ${publicOrigin}`,
      "",
      "Sign in as:",
      names,
      "",
      "Company AI: as the admin, add an OpenAI-compatible connection in the company settings",
      `with the base URL https://${modelHost}/v1 and any key. It answers from a stand-in model`,
      "on this machine. Each answer counts 1,200 tokens in and up to 800 out.",
      "",
      `Logs are in ${logs}. Press Ctrl+C to stop everything.`,
      "",
    ].join("\n"),
  );
}

function readPeople(list, firstPort) {
  const handles = list
    .split(",")
    .map((handle) => handle.trim().toLowerCase())
    .filter(Boolean);
  if (handles.length === 0 || handles.some((handle) => !/^[a-z][a-z0-9]{0,20}$/.test(handle))) {
    fail("POLEN_LOCAL_CLOUD_PEOPLE takes short lowercase names separated by commas, for example ada,bruno.");
  }
  return [...new Set(handles)].map((handle, index) => ({
    email: `${handle}@${companyDomain}`,
    computer: `moss-${handle}`,
    displayName: `${handle[0].toUpperCase()}${handle.slice(1)}`,
    port: firstPort + index,
  }));
}

async function prepareKeys(home, people) {
  const { deriveComputerKey, deriveDriveKey, deriveOrgKey, deriveServiceKey } = await import(
    pathToFileURL(join(root, "packages/identity/src/index.ts")).href
  );
  const path = join(home, "keys.json");
  const fresh = () => randomBytes(32).toString("base64");
  const stored = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const masters = {
    identity: stored.identity ?? fresh(),
    drive: stored.drive ?? fresh(),
    org: stored.org ?? fresh(),
    orgSecret: stored.orgSecret ?? fresh(),
    session: stored.session ?? fresh(),
    signInSecret: stored.signInSecret ?? randomBytes(24).toString("hex"),
    stores: { ...stored.stores },
  };
  for (const person of people) masters.stores[person.computer] ??= fresh();
  writeFileSync(path, JSON.stringify(masters), { mode: 0o600 });
  const bytes = (value) => Buffer.from(value, "base64");
  const computers = {};
  for (const person of people) {
    computers[person.computer] = {
      identity: deriveComputerKey(bytes(masters.identity), person.computer).toString("base64"),
      drive: deriveDriveKey(bytes(masters.drive), person.computer).toString("base64"),
      org: deriveOrgKey(bytes(masters.org), person.computer).toString("base64"),
      store: masters.stores[person.computer],
    };
  }
  return {
    ...masters,
    driveOrg: deriveServiceKey(bytes(masters.org), "drive").toString("base64"),
    computers,
  };
}

function preparePostgres(home, port, logs) {
  const bin = postgresBin();
  const data = join(home, "postgres");
  const tool = (name) => join(bin, name);
  const running = () => {
    try {
      execFileSync(tool("pg_ctl"), ["-D", data, "status"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  return {
    start() {
      if (!existsSync(join(data, "PG_VERSION"))) {
        execFileSync(tool("initdb"), ["-D", data, "-U", "moss", "-A", "trust", "-E", "UTF8", "--no-locale"], {
          stdio: "ignore",
        });
        appendFileSync(
          join(data, "postgresql.conf"),
          "\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\n",
        );
      }
      if (running()) execFileSync(tool("pg_ctl"), ["-D", data, "-m", "fast", "stop"], { stdio: "ignore" });
      execFileSync(tool("pg_ctl"), ["-D", data, "-l", join(logs, "postgres.log"), "-o", `-p ${port}`, "-w", "start"], {
        stdio: "ignore",
      });
      for (const name of ["moss_org", "moss_drive"]) {
        try {
          execFileSync(tool("createdb"), ["-h", "127.0.0.1", "-p", String(port), "-U", "moss", name], {
            stdio: ["ignore", "ignore", "pipe"],
          });
        } catch (error) {
          if (!String(error.stderr ?? "").includes("already exists")) throw error;
        }
      }
    },
    stop() {
      if (running()) execFileSync(tool("pg_ctl"), ["-D", data, "-m", "fast", "stop"], { stdio: "ignore" });
    },
  };
}

function localChromium() {
  const chosen = process.env.POLEN_LOCAL_CHROMIUM;
  if (chosen) return chosen;
  const places = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ];
  return places.find((path) => existsSync(path)) ?? null;
}

function postgresBin() {
  const places = [process.env.POLEN_PG_BIN, ...(process.env.PATH ?? "").split(delimiter)].filter(Boolean);
  const found = places.find((place) => ["pg_ctl", "initdb", "createdb"].every((name) => existsSync(join(place, name))));
  if (!found) {
    fail(
      "PostgreSQL was not found. Install it, for example with `brew install postgresql@17`, or set POLEN_PG_BIN to the folder that has pg_ctl.",
    );
  }
  return found;
}

function signInServer(issuer, people) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = { ...publicKey.export({ format: "jwk" }), kid: "local", alg: "RS256", use: "sig" };
  const codes = new Map();
  const sendJson = (response, status, body) => {
    response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(body));
  };
  const escape = (text) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
  return async (request, response) => {
    const url = new URL(request.url ?? "/", issuer);
    if (url.pathname === "/.well-known/openid-configuration") {
      return sendJson(response, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
      });
    }
    if (url.pathname === "/jwks") return sendJson(response, 200, { keys: [key] });
    if (url.pathname === "/authorize") {
      const redirect = url.searchParams.get("redirect_uri") ?? "";
      if (url.searchParams.get("client_id") !== signInClientId || !redirect.startsWith("http://127.0.0.1:")) {
        return sendJson(response, 400, { error: "invalid_request" });
      }
      const person = people.find((entry) => entry.email === url.searchParams.get("email"));
      if (!person) {
        const links = people
          .map((entry) => {
            const next = new URL(url);
            next.searchParams.set("email", entry.email);
            return `<li><a data-email="${escape(entry.email)}" href="${escape(`${next.pathname}${next.search}`)}">${escape(entry.displayName)}</a> <span>${escape(entry.email)}</span></li>`;
          })
          .join("");
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return response.end(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stand-in sign-in</title><body style="font:16px system-ui;margin:48px auto;max-width:420px;padding:0 16px"><h1 style="font-size:20px">Stand-in sign-in</h1><p>Only for trying ${brand.name} on this computer. Choose who you are.</p><ul style="line-height:2">${links}</ul></body>`,
        );
      }
      const code = randomBytes(24).toString("base64url");
      codes.set(code, { person, nonce: url.searchParams.get("nonce"), expiresAt: Date.now() + 60_000 });
      const back = new URL(redirect);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      response.writeHead(302, { location: back.toString(), "cache-control": "no-store" });
      return response.end();
    }
    if (url.pathname === "/token" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const form = new URLSearchParams(body);
      const code = form.get("code") ?? "";
      const entry = codes.get(code);
      codes.delete(code);
      if (!entry || entry.expiresAt < Date.now()) return sendJson(response, 400, { error: "invalid_grant" });
      const now = Math.floor(Date.now() / 1000);
      const idToken = signedToken(privateKey, {
        iss: issuer,
        aud: signInClientId,
        sub: entry.person.email,
        email: entry.person.email,
        email_verified: true,
        hd: companyDomain,
        name: entry.person.displayName,
        ...(entry.nonce ? { nonce: entry.nonce } : {}),
        iat: now,
        exp: now + 600,
      });
      return sendJson(response, 200, {
        access_token: randomBytes(16).toString("hex"),
        token_type: "Bearer",
        id_token: idToken,
      });
    }
    sendJson(response, 404, { error: "not_found" });
  };
}

function signedToken(privateKey, claims) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", kid: "local", typ: "JWT" })}.${encode(claims)}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(privateKey).toString("base64url")}`;
}

function modelServer() {
  return async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const path = new URL(request.url ?? "/", "http://model.invalid").pathname;
    if (path.endsWith("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "northwind-large", object: "model" },
            { id: "northwind-small", object: "model" },
          ],
        }),
      );
    }
    if (!path.endsWith("/chat/completions")) {
      response.writeHead(404, { "content-type": "application/json" });
      return response.end(JSON.stringify({ error: { message: "not found" } }));
    }
    const parsed = readJson(body);
    if (!parsed) {
      response.writeHead(400, { "content-type": "application/json" });
      return response.end(JSON.stringify({ error: { message: "invalid JSON" } }));
    }
    const model = typeof parsed.model === "string" ? parsed.model : "northwind-large";
    const usage = usageFor(parsed);
    const finish = usage.completion_tokens < fullAnswerTokens ? "length" : "stop";
    if (!parsed.stream) {
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(
        JSON.stringify({
          id: "local",
          object: "chat.completion",
          model,
          choices: [{ index: 0, message: { role: "assistant", content: modelReply }, finish_reason: finish }],
          usage,
        }),
      );
    }
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    const send = (value) => response.write(`data: ${JSON.stringify(value)}\n\n`);
    for (const word of modelReply.split(" ")) {
      send({
        id: "local",
        object: "chat.completion.chunk",
        model,
        choices: [{ index: 0, delta: { content: `${word} ` } }],
      });
    }
    send({
      id: "local",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta: {}, finish_reason: finish }],
      usage,
    });
    response.end("data: [DONE]\n\n");
  };
}

function readJson(text) {
  try {
    const value = JSON.parse(text || "{}");
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function usageFor(request) {
  const asked = [request.max_completion_tokens, request.max_tokens].find(
    (value) => Number.isInteger(value) && value > 0,
  );
  const completion = Math.min(fullAnswerTokens, asked ?? fullAnswerTokens);
  return { prompt_tokens: promptTokens, completion_tokens: completion, total_tokens: promptTokens + completion };
}

function frontServer(gatewayPort, webPort) {
  const targetOf = (path) => (/^\/(gateway|api|auth)(\/|\?|$)/.test(path) ? gatewayPort : webPort);
  const handler = (incoming, outgoing) => {
    const forwarded = httpRequest(
      {
        host: "127.0.0.1",
        port: targetOf(incoming.url ?? "/"),
        method: incoming.method,
        path: incoming.url,
        headers: incoming.headers,
      },
      (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(outgoing);
      },
    );
    forwarded.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502, { "content-type": "text/plain" });
      outgoing.end("Still starting. Reload in a moment.\n");
    });
    incoming.pipe(forwarded);
  };
  handler.upgrade = (incoming, socket, head) => {
    const upstream = connect(targetOf(incoming.url ?? "/"), "127.0.0.1", () => {
      const lines = [`${incoming.method} ${incoming.url} HTTP/1.1`];
      for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
        lines.push(`${incoming.rawHeaders[index]}: ${incoming.rawHeaders[index + 1]}`);
      }
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  };
  return handler;
}

function listen(handler, port) {
  const server = createServer((request, response) => {
    Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
  if (handler.upgrade) server.on("upgrade", handler.upgrade);
  return new Promise((done, failed) => {
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => done(server));
  });
}

function accepts(port) {
  return new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.once("error", () => done(false));
  });
}

function exited(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      done();
    }, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      done();
    });
  });
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
