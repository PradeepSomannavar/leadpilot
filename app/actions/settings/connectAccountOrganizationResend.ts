"use server";

import { clientIpFromHeaders } from "@/lib/http/customer-ip";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/can-administer-company";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { verifyDomainInResend } from "@/lib/email/organization-resend";
import {
  organizationResendAccountSchema,
  type OrganizationResendAccountInput,
} from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

export type ConnectResendAccountResult =
  | { ok: true }
  | ResendAccountFailure;

/** Failure result shared by both actions. */
type ResendAccountFailure = {
  ok: false;
  error:
    | "validation_failed"
    | "unauthenticated"
    | "forbidden_tenant"
    | "forbidden_role"
    | "mfa_required"
    /** Resend rejected the key (or the call failed); the domain is not at fault. */
    | "chave_recusada"
    | "permissao_insuficiente"
    | "consulta_indisponivel"
    | "envio_desabilitado"
    /** The address domain is not VERIFIED on the account (criterion E). */
    | "dominio_nao_verificado"
    | "sem_endereco"
    /** The installation has no encryption key; the account cannot be saved. */
    | "cifra_indisponivel"
    | "nao_gravou"
    | "db_error";
  details?: unknown;
};

type Authorized =
  | { ok: true; orgId: string; userId: string; requestId: string | null; ip: string | null; userAgent: string | null }
  | { ok: false; falha: ResendAccountFailure };

/** Same access checks as `updateMarcaDaOrganizacao`; see that action for the rationale. */
async function authorize(): Promise<Authorized> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, falha: { ok: false, error: "unauthenticated" } };
  if (supportWriteError(authUser.support)) return { ok: false, falha: { ok: false, error: "forbidden_role" } };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, falha: { ok: false, error: "forbidden_tenant" } };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, falha: { ok: false, error: "forbidden_role" } };
  }
  // AFTER the role check: users without the role get `forbidden_role`; those with it
  // are asked for the second factor, in the same order as the branding action.
  if (await isMfaOutstanding()) return { ok: false, falha: { ok: false, error: "mfa_required" } };
  const hdrs = await headers();
  return {
    ok: true,
    orgId: activeOrg.orgId,
    userId: authUser.id,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent") ?? null,
  };
}

/** Connects the organization's Resend ACCOUNT (#3287, bring-your-own-account slice). */
export async function connectOrganizationResendAccount(
  input: OrganizationResendAccountInput,
): Promise<ConnectResendAccountResult> {
  const parsed = organizationResendAccountSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }
  const actor = await authorize();
  if (!actor.ok) return actor.falha;

  const { api_key, from_email } = parsed.data;

  // The DOMAIN must be VERIFIED on the account (criterion E). Rejecting here with
  // a specific message avoids "connecting" an account that would fail on every …
  const verification = await verifyDomainInResend(api_key, from_email);
  if (!verification.ok) {
    if (verification.motivo === "dominio_nao_verificado") {
      return { ok: false, error: "dominio_nao_verificado", details: verification.dominio };
    }
    return { ok: false, error: verification.motivo };
  }

  // ENCRYPT before saving. Fail closed: without the installation's encryption
  // key, the account cannot be saved securely, and saving plaintext …
  let envelope: ReturnType<typeof encryptKey>;
  try {
    envelope = encryptKey(api_key);
  } catch (err) {
    logger.warn("conta Resend: cifra indisponível; nada foi gravado", {
      detalhe: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, error: "cifra_indisponivel" };
  }

  // `upsert` on the primary key: reconnecting replaces the key/address without leaving two rows.
  const { data, error } = await createAdminClient()
    .from("organization_resend_accounts")
    .upsert(
      {
        organization_id: actor.orgId,
        api_key_ciphertext: bufToBytea(envelope.ciphertext),
        api_key_iv: bufToBytea(envelope.iv),
        api_key_tag: bufToBytea(envelope.tag),
        api_key_last4: envelope.last4,
        from_email,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id" },
    )
    .select("organization_id");

  if (error) return { ok: false, error: "db_error" };
  // Guard from issue #144: empty `data` means the write matched no row. The
  // screen cannot say "connected" if nothing was saved.
  if (!data || data.length !== 1) return { ok: false, error: "nao_gravou" };

  await audit({
    // EVENT, never IDENTITY: neither the key nor the address goes into the audit
    // trail, only the fact that the organization connected a Resend account.
    action: "org.resend_account_connected",
    actorUserId: actor.userId,
    organizationId: actor.orgId,
    resourceType: "organization",
    resourceId: actor.orgId,
    requestId: actor.requestId,
    ip: actor.ip,
    userAgent: actor.userAgent,
    metadata: {
      fields_changed: ["api_key", "from_email"],
      dominio_verificado: true,
    },
  });

  revalidatePath("/app/settings/branding");
  return { ok: true };
}

/**
 * Disconnects the organization's Resend account by deleting the row. Sending
 * immediately falls back to the platform router (this is the invariant …
 */
export async function disconnectOrganizationResendAccount(): Promise<
  ConnectResendAccountResult
> {
  const actor = await authorize();
  if (!actor.ok) return actor.falha;

  const { error } = await createAdminClient()
    .from("organization_resend_accounts")
    .delete()
    .eq("organization_id", actor.orgId);
  if (error) return { ok: false, error: "db_error" };

  await audit({
    action: "org.resend_account_disconnected",
    actorUserId: actor.userId,
    organizationId: actor.orgId,
    resourceType: "organization",
    resourceId: actor.orgId,
    requestId: actor.requestId,
    ip: actor.ip,
    userAgent: actor.userAgent,
    metadata: { fields_changed: ["api_key", "from_email"] },
  });

  revalidatePath("/app/settings/branding");
  return { ok: true };
}
