// @vitest-environment node
import { createServer, type Server, type Socket } from "node:net";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SmtpConfig } from "@/lib/email/config";

const state = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_APP_URL: "https://crm.example.com" },
  config: {} as SmtpConfig,
}));
vi.mock("@/lib/env", () => ({ env: state.env }));
vi.mock("@/lib/email/config", () => ({ getSmtpConfig: async () => state.config }));



let server: Server;
let sockets: Set<Socket>;
let greetings: string[];
let messages: string[];

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(os, "hostname").mockReturnValue("21ce6ab200ec");
  state.env.NEXT_PUBLIC_APP_URL = "https://crm.example.com";
  sockets = new Set();
  greetings = [];
  messages = [];
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.write("220 smtp.example.test ESMTP\r\n");
    let buffer = "";
    let inData = false;
    let message = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const row = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (inData) {
          if (row === ".") {
            messages.push(message);
            message = "";
            inData = false;
            socket.write("250 2.0.0 accepted\r\n");
          } else message += `${row}\r\n`;
        } else if (/^(EHLO|HELO) /.test(row)) {
          greetings.push(row);


          socket.write("250-smtp.example.test\r\n250 PIPELINING\r\n");
        } else if (row === "DATA") {
          inData = true;
          socket.write("354 End with a dot\r\n");
        } else if (row === "QUIT") {
          socket.end("221 Bye\r\n");
        } else socket.write("250 OK\r\n");
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("SMTP local sem porta");
  state.config = {
    host: "127.0.0.1",
    port: address.port,
    security: "none",
    username: "",
    password: "",
    fromEmail: "convites@example.com",
    fromName: "CRM de teste",
    source: "database",
  };
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  vi.restoreAllMocks();
});

const invitation = {
  to: "pessoa@example.net",
  subject: "Convite de teste local",
  html: "<p>Você recebeu um convite.</p>",
};

describe("installation SMTP identity", () => {
  it("sends with public domain even with short Docker hostname", async () => {
    const { sendEmail } = await import("@/lib/email/smtp");
    expect(await sendEmail(invitation)).toMatchObject({ ok: true, id: expect.any(String) });
    expect(greetings).toEqual(["EHLO crm.example.com"]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("<convites@example.com>");
  });

  it("verification uses the same identity and does not send a message", async () => {
    const { checkSmtpConfiguration } = await import("@/lib/email/smtp");
    expect(await checkSmtpConfiguration()).toEqual({ ok: true });
    expect(greetings).toEqual(["EHLO crm.example.com"]);
    expect(messages).toHaveLength(0);
  });

  it.each([
    ["https://crm.example.org:8443/base?origem=teste#inicio", "crm.example.org"],
    ["http://192.0.2.10:3000", "[192.0.2.10]"],
    ["http://[2001:db8::10]:3000", "[IPv6:2001:db8::10]"],
    ["http://localhost:3000", "[127.0.0.1]"],
    ["http://crm:3000", "[127.0.0.1]"],
  ])("only uses the identity of %s: %s", async (url, name) => {
    state.env.NEXT_PUBLIC_APP_URL = url;
    const { sendEmail } = await import("@/lib/email/smtp");
    expect(await sendEmail(invitation)).toMatchObject({ ok: true });
    expect(greetings).toEqual([`EHLO ${name}`]);
  });

  it("the cache does not retain a previous domain identity", async () => {
    const { sendEmail } = await import("@/lib/email/smtp");
    expect(await sendEmail(invitation)).toMatchObject({ ok: true });
    state.env.NEXT_PUBLIC_APP_URL = "https://outro.example.org";
    expect(await sendEmail(invitation)).toMatchObject({ ok: true });
    expect(greetings).toEqual(["EHLO crm.example.com", "EHLO outro.example.org"]);
  });

  it("Without SMTP configured, it does not attempt to open a connection or claim sending", async () => {
    state.config.fromEmail = "";
    const { sendEmail, checkSmtpConfiguration } = await import("@/lib/email/smtp");
    expect(await sendEmail(invitation)).toEqual({ ok: false, error: "not_configured" });
    expect(await checkSmtpConfiguration()).toEqual({ ok: false, reason: "not_configured" });
    expect(greetings).toEqual([]);
    expect(messages).toEqual([]);
  });
});
