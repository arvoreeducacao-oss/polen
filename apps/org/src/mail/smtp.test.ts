import { createServer, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { SmtpError, SmtpTransport, dotStuff } from "./smtp.ts";

type Script = {
  greeting?: string;
  capabilities?: string[];
  answers?: Partial<Record<"auth" | "mail" | "rcpt" | "data", string>>;
};

type FakeServer = { port: number; commands: string[]; messages: string[]; close: () => Promise<void> };

const servers: FakeServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

async function fakeSmtp(script: Script = {}): Promise<FakeServer> {
  const commands: string[] = [];
  const messages: string[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let buffer = "";
    let inData = false;
    let data = "";
    let loginStep = 0;
    socket.write(`${script.greeting ?? "220 smtp.northwind.example ready"}\r\n`);
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (line === ".") {
            inData = false;
            messages.push(data);
            data = "";
            socket.write(`${script.answers?.data ?? "250 queued"}\r\n`);
          } else {
            data += `${line}\r\n`;
          }
          continue;
        }
        commands.push(line);
        if (loginStep > 0) {
          socket.write(loginStep === 1 ? "334 UGFzc3dvcmQ6\r\n" : "235 ok\r\n");
          loginStep = loginStep === 1 ? 2 : 0;
          continue;
        }
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          const caps = script.capabilities ?? ["AUTH PLAIN LOGIN"];
          socket.write(
            ["250-smtp.northwind.example", ...caps.map((cap) => `250-${cap}`), "250 OK"].join("\r\n") + "\r\n",
          );
        } else if (line === "AUTH LOGIN") {
          loginStep = 1;
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (verb === "AUTH") socket.write(`${script.answers?.auth ?? "235 ok"}\r\n`);
        else if (verb === "MAIL") socket.write(`${script.answers?.mail ?? "250 ok"}\r\n`);
        else if (verb === "RCPT") socket.write(`${script.answers?.rcpt ?? "250 ok"}\r\n`);
        else if (verb === "DATA") {
          inData = true;
          socket.write("354 go ahead\r\n");
        } else if (verb === "QUIT") {
          socket.write("221 bye\r\n");
          socket.end();
        } else socket.write("502 unknown\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const fake: FakeServer = {
    port,
    commands,
    messages,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
  servers.push(fake);
  return fake;
}

function transport(port: number, user: string | null = "apikey"): SmtpTransport {
  return new SmtpTransport({
    host: "127.0.0.1",
    port,
    security: "none",
    user,
    password: user ? "northwind-test-password" : null,
    clientName: "northwind.example",
    timeoutMs: 2000,
  });
}

const envelope = {
  from: "polen@northwind.example",
  to: "iara@northwind.example",
  message: "Subject: hi\r\n\r\n.starts with a dot\r\nbody\r\n",
};

describe("the SMTP transport", () => {
  it("says hello, signs in with PLAIN, and sends the message with its dots stuffed", async () => {
    const server = await fakeSmtp();
    await transport(server.port).send(envelope);
    expect(server.commands[0]).toBe("EHLO northwind.example");
    expect(server.commands[1]).toBe(
      `AUTH PLAIN ${Buffer.from("\u0000apikey\u0000northwind-test-password").toString("base64")}`,
    );
    expect(server.commands.slice(2)).toEqual([
      "MAIL FROM:<polen@northwind.example>",
      "RCPT TO:<iara@northwind.example>",
      "DATA",
      "QUIT",
    ]);
    expect(server.messages).toEqual(["Subject: hi\r\n\r\n..starts with a dot\r\nbody\r\n"]);
  });

  it("falls back to LOGIN and skips sign-in when there is no user", async () => {
    const login = await fakeSmtp({ capabilities: ["AUTH LOGIN"] });
    await transport(login.port).send(envelope);
    expect(login.commands.slice(1, 4)).toEqual([
      "AUTH LOGIN",
      Buffer.from("apikey").toString("base64"),
      Buffer.from("northwind-test-password").toString("base64"),
    ]);
    expect(login.messages).toHaveLength(1);

    const open = await fakeSmtp({ capabilities: [] });
    await transport(open.port, null).send(envelope);
    expect(open.commands.some((command) => command.startsWith("AUTH"))).toBe(false);
  });

  it("refuses to go on without TLS when the server does not offer STARTTLS", async () => {
    const server = await fakeSmtp({ capabilities: ["AUTH PLAIN"] });
    const secure = new SmtpTransport({
      host: "127.0.0.1",
      port: server.port,
      security: "starttls",
      user: "apikey",
      password: "northwind-test-password",
      clientName: "northwind.example",
      timeoutMs: 2000,
    });
    await expect(secure.send(envelope)).rejects.toMatchObject({ stage: "tls" });
    expect(server.commands.some((command) => command.startsWith("AUTH"))).toBe(false);
  });

  it("treats a refused recipient as permanent and a busy server as worth retrying", async () => {
    const refused = await fakeSmtp({ answers: { rcpt: "550 no such mailbox" } });
    const rejection = await transport(refused.port)
      .send(envelope)
      .catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(SmtpError);
    expect((rejection as SmtpError).permanent).toBe(true);

    const busy = await fakeSmtp({ greeting: "421 try later" });
    const later = await transport(busy.port)
      .send(envelope)
      .catch((error: unknown) => error);
    expect((later as SmtpError).permanent).toBe(false);

    const wrongKey = await fakeSmtp({ answers: { auth: "535 bad credentials" } });
    const auth = await transport(wrongKey.port)
      .send(envelope)
      .catch((error: unknown) => error);
    expect((auth as SmtpError).permanent).toBe(false);
  });

  it("fails without hanging when nothing listens", async () => {
    const server = await fakeSmtp();
    const port = server.port;
    await server.close();
    servers.splice(servers.indexOf(server), 1);
    await expect(transport(port).send(envelope)).rejects.toMatchObject({ stage: "connect" });
  });

  it("refuses addresses that could inject commands", async () => {
    const server = await fakeSmtp();
    await expect(
      transport(server.port).send({ ...envelope, to: "iara@northwind.example>\r\nRCPT TO:<x@y.example" }),
    ).rejects.toBeInstanceOf(SmtpError);
    expect(server.commands).toEqual([]);
  });
});

describe("dot stuffing", () => {
  it("doubles a leading dot on every line and ends with a line break", () => {
    expect(dotStuff(".a\n.b\r\nc")).toBe("..a\r\n..b\r\nc\r\n");
  });
});
