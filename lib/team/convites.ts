/** Convite de time como REGISTRO, não só como token. */
import type { EmailDeliveryError } from "@/lib/email/roteador";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { issueInvite } from "@/lib/auth/issue-invite";
import { signInviteToken } from "@/lib/auth/invite-token";
import {
  INTERFACE_COMPLETA,
  interfaceSettingsSchema,
  type InterfaceSettings,
} from "@/lib/navigation/interface";
import type { Role } from "@/lib/schemas/team";
import {
  conviteEstaEmAberto,
  statusConvite,
  type CamposDeStatus,
  type StatusConvite,
} from "@/lib/team/convite-status";

export { conviteEstaEmAberto, statusConvite };
export type { CamposDeStatus, StatusConvite };

export interface ConviteDeTime {
  id: string;
  organization_id: string;
  email: string;
  role: Role;
  interface_settings: InterfaceSettings;
  invited_by: string | null;
  inviter_name: string | null;
  email_dispatched: boolean;
  created_at: string;
  last_sent_at: string;
  resend_count: number;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
}

/**
 * Reconstrói o link de aceite de uma linha pendente. O token é stateless — não
 * o guardamos —, então re-assinamos com os campos da linha.
 */
export function linkDeAceite(row: ConviteDeTime): string {
  const token = signInviteToken({
    invite_id: row.id,
    email: row.email,
    organization_id: row.organization_id,
    role: row.role,
    iat: Math.floor(Date.parse(row.last_sent_at) / 1000),
    exp: Math.floor(Date.parse(row.expires_at) / 1000),
    invited_by: row.invited_by ?? undefined,
    interface_settings: row.interface_settings,
  });
  return `${env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "")}/team/accept-invite/${token}`;
}

interface EmitirParams {
  organizationId: string;
  orgName: string;
  email: string;
  role: Role;
  interfaceSettings?: InterfaceSettings;
  inviterId: string;
  inviterName: string;
  requestId: string;
}

export interface ResultadoEmissao {
  convite: ConviteDeTime;
  accept_url: string;
  email_dispatched: boolean;
  /**
   * Por que o e-mail não saiu, quando não saiu. Vocabulário de
   * `lib/email/roteador.ts`. NÃO é gravado na linha do convite:
   */
  email_error?: EmailDeliveryError;
  /** true = renovou uma linha pendente que já existia (reenvio). */
  renovado: boolean;
}

/**
 * Emite (ou renova) um convite: assina o token, dispara o e-mail, audita
 * `member.invited` (tudo dentro de `issueInvite`) e grava/atualiza a linha em …
 */
export async function emitirConvite(
  admin: SupabaseClient,
  params: EmitirParams,
): Promise<ResultadoEmissao> {
  const email = params.email.trim().toLowerCase();
  const interfaceSettings = interfaceSettingsSchema.parse(
    params.interfaceSettings ?? INTERFACE_COMPLETA,
  );

  const { data: pendente } = await admin
    .from("team_invites")
    .select("id, resend_count")
    .eq("organization_id", params.organizationId)
    .eq("email", email)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .maybeSingle();

  const inviteId = (pendente?.id as string | undefined) ?? randomUUID();
  const issuedAt = Math.floor(Date.now() / 1000);

  const emitido = await issueInvite({
    email,
    role: params.role,
    interfaceSettings,
    organizationId: params.organizationId,
    orgName: params.orgName,
    inviterId: params.inviterId,
    inviterName: params.inviterName,
    requestId: params.requestId,
    inviteId,
    issuedAt,
  });

  const nowIso = new Date().toISOString();
  const base = {
    organization_id: params.organizationId,
    email,
    role: params.role,
    interface_settings: interfaceSettings,
    invited_by: params.inviterId,
    inviter_name: params.inviterName,
    email_dispatched: emitido.email_dispatched,
    last_sent_at: nowIso,
    expires_at: emitido.expires_at,
  };

  const { data: row, error } = pendente
    ? await admin
        .from("team_invites")
        .update({ ...base, resend_count: (pendente.resend_count as number) + 1 })
        .eq("id", inviteId)
        .select("*")
        .single()
    : await admin
        .from("team_invites")
        .insert({ id: inviteId, ...base })
        .select("*")
        .single();

  if (error) throw error;

  return {
    convite: row as ConviteDeTime,
    accept_url: emitido.accept_url,
    email_dispatched: emitido.email_dispatched,
    email_error: emitido.email_error,
    renovado: !!pendente,
  };
}

/**
 * Reenvia um convite que já existe: re-assina o token com o `invite_id` da
 * linha, dispara o e-mail de novo, audita `member.invited` (via `issueInvite`) …
 */
export async function reenviarConvite(
  admin: SupabaseClient,
  params: {
    convite: ConviteDeTime;
    orgName: string;
    actorId: string;
    actorName: string;
    requestId: string;
  },
): Promise<ResultadoEmissao | null> {
  const { convite } = params;
  const emitido = await issueInvite({
    email: convite.email,
    role: convite.role,
    interfaceSettings: convite.interface_settings,
    organizationId: convite.organization_id,
    orgName: params.orgName,
    inviterId: params.actorId,
    inviterName: params.actorName,
    requestId: params.requestId,
    inviteId: convite.id,
    issuedAt: Math.floor(Date.now() / 1000),
  });

  const { data: row, error } = await admin
    .from("team_invites")
    .update({
      email_dispatched: emitido.email_dispatched,
      last_sent_at: new Date().toISOString(),
      expires_at: emitido.expires_at,
      resend_count: convite.resend_count + 1,
    })
    .eq("id", convite.id)
    .is("accepted_at", null)
    .is("revoked_at", null)
    .select("*")
    .maybeSingle();

  if (error) throw error;
  if (!row) return null;

  return {
    convite: row as ConviteDeTime,
    accept_url: emitido.accept_url,
    email_dispatched: emitido.email_dispatched,
    email_error: emitido.email_error,
    renovado: true,
  };
}
