import { Resend, type Domain, type GetDomainResponseSuccess } from "resend";
import type { SupabaseClient } from "@supabase/supabase-js";

import { byteaToBuffer, decryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { classifyResendError, fromAddress } from "@/lib/email/resend";

export interface OrganizationResendAccount {
  readonly apiKey: string;
  readonly fromEmail: string;
}

interface SendArgsOfAccount {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  fromName?: string;
  tags?: { name: string; value: string }[];
}

export interface OrganizationAccountResult {
  ok: boolean;
  id?: string;
  error?: "not_configured" | "send_failed" | "rate_limited" | "dominio_nao_verificado";
  details?: string;
}

export interface ResendAccountStatus {
  readonly from_email: string;
  readonly api_key_last4: string;
}

export type DomainVerification =
  | { ok: true }
  | { ok: false; motivo: "sem_endereco" }
  | { ok: false; motivo: "chave_recusada" }
  | { ok: false; motivo: "permissao_insuficiente" | "consulta_indisponivel" }
  | { ok: false; motivo: "envio_desabilitado" }
  | { ok: false; motivo: "dominio_nao_verificado"; dominio: string };

function domainOf(address: string): string | null {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return null;
  const cutoff = address.lastIndexOf("@");
  if (cutoff <= 0 || cutoff === address.length - 1) return null;
  return (
    address
      .slice(cutoff + 1)
      .trim()
      .toLowerCase() || null
  );
}

function reasonOfQuery(error: {
  name: string;
  statusCode?: number | null;
}): "chave_recusada" | "permissao_insuficiente" | "consulta_indisponivel" {
  if (
    error.name === "invalid_permission" ||
    (error.name === "restricted_api_key" && error.statusCode === 401)
  ) {
    return "permissao_insuficiente";
  }
  if (
    ["validation_error", "missing_api_key", "restricted_api_key", "suspended_api_key"].includes(
      error.name,
    )
  ) {
    return "chave_recusada";
  }
  return "consulta_indisponivel";
}

async function locateDomainInResend(
  apiKey: string,
  fromEmail: string,
): Promise<
  Exclude<DomainVerification, { ok: true }> | { ok: true; client: Resend; dominio: Domain }
> {
  const addressLocal = (fromEmail ?? "").trim();
  const domain = domainOf(addressLocal);
  if (!domain || !fromAddress(addressLocal)) return { ok: false, motivo: "sem_endereco" };
  const client = new Resend(apiKey);
  let response: Awaited<ReturnType<Resend["domains"]["list"]>>;
  try {
    response = await client.domains.list();
  } catch {
    return { ok: false, motivo: "consulta_indisponivel" };
  }
  if (response.error) return { ok: false, motivo: reasonOfQuery(response.error) };
  if (!response.data) return { ok: false, motivo: "consulta_indisponivel" };
  const domainsLocal = response.data.data;
  if (!Array.isArray(domainsLocal)) return { ok: false, motivo: "consulta_indisponivel" };
  const found = domainsLocal.find(
    (d) => typeof d?.name === "string" && d.name.toLowerCase() === domain,
  );
  if (!found) return { ok: false, motivo: "dominio_nao_verificado", dominio: domain };
  return { ok: true, client, dominio: found };
}

export async function verifyDomainInResend(
  apiKey: string,
  fromEmail: string,
): Promise<DomainVerification> {
  const query = await locateDomainInResend(apiKey, fromEmail);
  if (!query.ok) return query;
  if (query.dominio.status !== "verified") {
    return {
      ok: false,
      motivo: "dominio_nao_verificado",
      dominio: query.dominio.name.toLowerCase(),
    };
  }
  if (query.dominio.capabilities?.sending === "disabled") {
    return { ok: false, motivo: "envio_desabilitado" };
  }
  return { ok: true };
}

export type OfficialResendAccountDomain = Pick<
  GetDomainResponseSuccess,
  "name" | "status" | "capabilities" | "records"
>;

export async function officialResendAccountDomain(
  account: OrganizationResendAccount,
): Promise<
  Exclude<DomainVerification, { ok: true }> | { ok: true; dominio: OfficialResendAccountDomain }
> {
  const queryLocal = await locateDomainInResend(account.apiKey, account.fromEmail);
  if (!queryLocal.ok) return queryLocal;
  if (!queryLocal.dominio.id) return { ok: false, motivo: "consulta_indisponivel" };
  try {
    const { data, error } = await queryLocal.client.domains.get(queryLocal.dominio.id);
    if (error) return { ok: false, motivo: reasonOfQuery(error) };
    if (
      !data ||
      data.name?.toLowerCase() !== queryLocal.dominio.name.toLowerCase() ||
      !Array.isArray(data.records) ||
      !["enabled", "disabled"].includes(data.capabilities?.sending)
    ) {
      return { ok: false, motivo: "consulta_indisponivel" };
    }
    return {
      ok: true,
      dominio: {
        name: data.name,
        status: data.status,
        capabilities: data.capabilities,
        records: data.records,
      },
    };
  } catch {
    return { ok: false, motivo: "consulta_indisponivel" };
  }
}

export function resendAccountFromRow(row: unknown): OrganizationResendAccount | null {
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (typeof r.from_email !== "string") return null;
  const fromEmail = r.from_email.trim();
  if (!domainOf(fromEmail) || !fromAddress(fromEmail)) return null;
  try {
    if (
      r.api_key_ciphertext === undefined ||
      r.api_key_iv === undefined ||
      r.api_key_tag === undefined
    ) {
      return null;
    }
    const apiKey = decryptKey({
      ciphertext: byteaToBuffer(r.api_key_ciphertext),
      iv: byteaToBuffer(r.api_key_iv),
      tag: byteaToBuffer(r.api_key_tag),
    });
    if (apiKey.length < 10) return null;
    return { apiKey, fromEmail };
  } catch {
    return null;
  }
}

export async function loadResendAccount(
  admin: SupabaseClient,
  organizationId: string,
): Promise<OrganizationResendAccount | null> {
  const { data, error } = await admin
    .from("organization_resend_accounts")
    .select("api_key_ciphertext, api_key_iv, api_key_tag, from_email")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) {
    logger.warn("conta Resend da organização: leitura indisponível; envio recusado", {
      codigo: error.code,
    });
    throw new Error("conta_resend_indisponivel");
  }
  if (data === null) return null;
  const accountLocal = resendAccountFromRow(data);
  if (!accountLocal) throw new Error("conta_resend_indisponivel");
  return accountLocal;
}

export async function resendAccountStatus(
  admin: SupabaseClient,
  organizationId: string,
): Promise<ResendAccountStatus | null> {
  const { data, error } = await admin
    .from("organization_resend_accounts")
    .select("from_email, api_key_last4")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error) throw new Error("conta_resend_indisponivel");
  if (data === null) return null;
  if (!data || typeof data.from_email !== "string" || typeof data.api_key_last4 !== "string")
    throw new Error("conta_resend_indisponivel");
  return { from_email: data.from_email, api_key_last4: data.api_key_last4 };
}

export async function sendThroughOrganizationAccount(
  accountLocal2: OrganizationResendAccount,
  args: SendArgsOfAccount,
): Promise<OrganizationAccountResult> {
  const from = fromAddress(accountLocal2.fromEmail, args.fromName);
  if (!from) return { ok: false, error: "not_configured" };
  const client = new Resend(accountLocal2.apiKey);
  try {
    const { data, error } = await client.emails.send({
      from,
      to: args.to,
      subject: args.subject,
      html: args.html,
      text: args.text,
      replyTo: args.replyTo,
      tags: args.tags,
    });
    if (error) {
      return {
        ok: false,
        error: classifyResendError(String(error.name || ""), error.message ?? ""),
        details: error.message,
      };
    }
    return { ok: true, id: data?.id };
  } catch (err) {
    return {
      ok: false,
      error: "send_failed",
      details: err instanceof Error ? err.message : String(err),
    };
  }
}
