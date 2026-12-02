import addressparser from "nodemailer/lib/addressparser";
import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";

import type { SmtpConfig } from "@/lib/email/config";
import { fromAddress } from "@/lib/email/resend";
import { formatFromAddress } from "@/lib/email/smtp";

const ADDRESS = "nao-responda@revenda.com.br";

const CONFIG: SmtpConfig = {
  host: "smtp.revenda.com.br",
  port: 465,
  security: "tls",
  username: ADDRESS,
  password: "segredo",
  fromEmail: ADDRESS,
  fromName: "",
  source: "environment",
};

const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "\n" });

async function inWire(from: string) {
  const info = await transport.sendMail({ from, to: "cliente@exemplo.com", subject: "s", text: "t" });

  const rows = String(info.message).replace(/\n[ \t]+/g, " ").split("\n");
  const header = rows.find((row) => row.startsWith("From:"));
  return {
    envelope: info.envelope.from,
    cabecalho: header,
    linhas: rows,
    caixas: addressparser((header ?? "").slice("From:".length)),
  };
}

const NAMES_WITH_ESPECIAIS = [
  "Silva, Lima Advogados",
  "contato@loja.com.br, Loja da Ana",
  "Ana (Loja)",
  "Loja: Ana",
  "Dr. Silva; Filhos",
  "Loja [Centro]",
  'Loja "da Ana"\\',
  "Loja da Ana\r\nReply-To: outra@exemplo.com",
];

describe.each([
  ["Resend", (name?: string) => fromAddress(ADDRESS, name)],
  ["SMTP", (name?: string) => formatFromAddress(CONFIG, name)],
])("sender by %s", (_, build) => {
  it.each(NAMES_WITH_ESPECIAIS)("%j continues to be ONE sender, with the address configured", async (name) => {
    const from = build(name);
    expect(from).not.toBeNull();
    const wire = await inWire(from as string);

    expect(wire.envelope).toBe(ADDRESS);
    expect(wire.caixas).toHaveLength(1);
    expect(wire.caixas[0]).not.toHaveProperty("group");
    expect(wire.caixas[0]).toMatchObject({ address: ADDRESS });
    expect(wire.linhas.filter((row) => /^reply-to:/i.test(row))).toEqual([]);
  });

  it("common name comes out the same as before, without quotation marks", async () => {
    expect(build("Loja da Ana")).toBe(`Loja da Ana <${ADDRESS}>`);
    const wire = await inWire(build("Loja da Ana") as string);
    expect(wire.caixas).toEqual([{ name: "Loja da Ana", address: ADDRESS }]);
  });

  it("accent is in the name; whoever codes is the transport", async () => {
    expect(build("Clínica São José")).toBe(`Clínica São José <${ADDRESS}>`);
    const wire = await inWire(build("Clínica São José") as string);
    expect(wire.cabecalho).toBe(`From: =?UTF-8?Q?Cl=C3=ADnica_S=C3=A3o_Jos=C3=A9?= <${ADDRESS}>`);
  });

  it("comma in the name is preserved, in quotation marks", () => {
    expect(build("Silva, Lima Advogados")).toBe(`"Silva, Lima Advogados" <${ADDRESS}>`);
  });

  it("name that is emptied during cleaning becomes the pure address, without launching", () => {
    expect(build("  \r\n ")).toBe(ADDRESS);
    expect(build('<>"\\')).toBe(ADDRESS);
    expect(build()).toBe(ADDRESS);
  });

  it("long name is cut to 78 characters", () => {
    const from = build("A".repeat(200)) as string;
    expect(from).toBe(`${"A".repeat(78)} <${ADDRESS}>`);
  });
});
