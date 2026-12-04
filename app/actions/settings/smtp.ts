"use server";
import { z } from "zod";
import { headers } from "next/headers";
import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import { checkSmtpConfiguration } from "@/lib/email/smtp";
import {
  FORMATO_DO_ENDERECO_DE_SERVIDOR,
  MENSAGEM_DO_ENDERECO_DE_SERVIDOR,
  saveSmtpConfig,
} from "@/lib/email/config";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";

const schema = z.object({
  host: z
    .string()
    .trim()
    .max(253)
    // Mirrors the `platform_smtp_settings_host` CHECK — now with `_`, per item 2
    // of issue #2804 (empty means "delete", which the constraint accepts as
    // NULL). Anything that is not a machine name — space, slash, `http://` — is
    // rejected BEFORE any write: this was how `_` reached the database and came
    // back as raw Postgres text on the screen.
    .refine(
      (value) => value === "" || FORMATO_DO_ENDERECO_DE_SERVIDOR.test(value),
      MENSAGEM_DO_ENDERECO_DE_SERVIDOR,
    ),
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(["starttls", "tls", "none"]),
  username: z.string().trim().max(320),
  password: z.string().max(500),
  from_email: z.string().trim().email().or(z.literal("")),
  from_name: z.string().trim().max(120),
});

export async function updateSmtp(input: z.input<typeof schema>) {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const error =
      field === "host"
        ? MENSAGEM_DO_ENDERECO_DE_SERVIDOR
        : field === "port"
          ? "Enter a port between 1 and 65535."
          : field === "from_email"
            ? "Enter only the sender's email, for example support@company.com."
            : field === "security"
              ? "Select STARTTLS, TLS, or No encryption."
              : "Review the SMTP details you entered.";
    return { ok: false as const, error };
  }

  const result = await saveSmtpConfig({
    host: parsed.data.host,
    port: parsed.data.port,
    security: parsed.data.security,
    username: parsed.data.username,
    password: parsed.data.password,
    fromEmail: parsed.data.from_email,
    fromName: parsed.data.from_name,
    updatedBy: user.id,
  });
  if (!result.ok) return result;

  const requestHeaders = await headers();
  await audit({
    action: "platform_smtp_settings.updated",
    actorUserId: user.id,
    resourceType: "platform_smtp_settings",
    requestId: requestHeaders.get("x-request-id") ?? undefined,
    ip: ipDoCliente(requestHeaders) ?? undefined,
    userAgent: requestHeaders.get("user-agent") ?? undefined,
    actingAsPlatformAdmin: true,
    metadata: {
      campos: ["host", "port", "security", "username", "from_email", "from_name"],
      senha_trocada: Boolean(parsed.data.password),
    },
  });
  return result;
}

export async function checkSmtp() {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  return checkSmtpConfiguration();
}
