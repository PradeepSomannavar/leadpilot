"use server";

/** LIGAR E DESLIGAR A VERIFICAÇÃO EM DUAS ETAPAS — a da conta e a da empresa. */
import { supportWriteError } from "@/lib/impersonate/support";
import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg, sessionAal, isMfaEnrolled, mfaEmDivida } from "@/lib/auth/server";
import { esquecerDispositivosConfiaveis } from "@/lib/auth/dispositivo-confiavel";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import {
  empresaExigeMfa,
  exigeCadastroDeMfa,
  papelMinimoValido,
  politicaDaEmpresa,
  type PapelMinimoDeMfa,
} from "@/lib/auth/politica-mfa";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDaPolitica =
  | { ok: true }
  /** `provarCodigo`: a sessão precisa do código AGORA (ex.: entrou por dispositivo confiável). */
  | { ok: false; erro: string; provarCodigo?: true };

/** O que a tela de Segurança envia: o nível mínimo e a carência, juntos. */
export interface AlvoDaPoliticaDeMfa {
  minRole: PapelMinimoDeMfa;
  /** 0..30 dias. `0` = bloqueio imediato, que é o comportamento de hoje. */
  graceDays: number;
}

/**
 * A empresa passa a exigir (ou deixa de exigir) a verificação — de QUEM, e com
 * QUANTOS DIAS de carência (#1533).
 */
export async function definirExigenciaDeMfa(
  alvo: AlvoDaPoliticaDeMfa | boolean,
): Promise<ResultadoDaPolitica> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "Your session expired. Sign in again." };
  if (supportWriteError(user.support)) return { ok: false, erro: "Read-only or closed follow-up." };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "No active company." };

  if (org.role !== "admin") {
    return { ok: false, erro: "Only an administrator can change this rule." };
  }
  // Depois do papel: só quem passaria por ele é cobrado pelo segundo fator.
  if (await mfaEmDivida()) {
    return { ok: false, erro: "Confirm two-step verification in this session." };
  }

  // `boolean` ainda é aceito: é a assinatura antiga desta mesma ação, e a
  // leitura legada (`mfa_required` sem `min_role`) significa exatamente ele …
  const corpo = typeof alvo === "object" && alvo !== null ? alvo : null;
  if (corpo === null && typeof alvo !== "boolean") return { ok: false, erro: "Invalid minimum role." };
  const minRole = corpo ? papelMinimoValido(corpo.minRole) : alvo === true ? "admin" : "none";
  if (minRole === null) return { ok: false, erro: "Invalid minimum role." };
  const graceDays = corpo ? corpo.graceDays : 0;
  if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 30) {
    return { ok: false, erro: "Invalid grace period: use 0 to 30 days." };
  }

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (erroLeitura) return { ok: false, erro: "I couldn't read the setting right now." };

  // `settings` é jsonb livre e compartilhado (o provedor de IA mora nele): ler,
  // mesclar e gravar preserva o que não é nosso.
  const settings = (atual?.settings ?? {}) as Record<string, unknown>;
  const security = (settings.security ?? {}) as Record<string, unknown>;

  // O valor atual é resolvido como a REGRA resolve: a chave nova, e na falta
  // dela o booleano legado (ausente = `none`).
  const cfg = politicaDaEmpresa(settings);
  const papelAtual = cfg.papelMinimo ?? (empresaExigeMfa(settings) ? "admin" : "none");
  if (papelAtual === minRole && cfg.diasDeCarencia === graceDays) {
    // Nada mudou: sem escrita e sem auditoria. Uma linha de audit dizendo que a
    // política "mudou" para o mesmo valor é ruído que ensina quem lê a desconfiar …
    return { ok: true };
  }

  const novo = {
    ...settings,
    security: {
      ...security,
      mfa_required: minRole !== "none",
      mfa_required_min_role: minRole,
      mfa_grace_days: graceDays,
      mfa_policy_changed_at: new Date().toISOString(),
    },
  };

  const { error } = await admin.from("organizations").update({ settings: novo }).eq("id", org.orgId);
  if (error) return { ok: false, erro: "I couldn't save that change right now." };

  // A troca fica auditada com o valor ANTERIOR e o NOVO — o critério de aceite
  // da issue.
  await audit({
    action: minRole !== "none" ? "security.mfa_exigida" : "security.mfa_dispensada",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: {
      papel_minimo_anterior: papelAtual,
      papel_minimo_novo: minRole,
      dias_de_carencia_anterior: cfg.diasDeCarencia,
      dias_de_carencia_novo: graceDays,
    },
  });

  // O gate mora no layout do app, que é servidor: sem invalidar, a mudança só
  // apareceria no próximo recarregamento completo.
  revalidatePath("/app", "layout");
  return { ok: true };
}

/** Desliga a verificação da PRÓPRIA conta, removendo os fatores. */
export async function desativarMfaDaConta(): Promise<ResultadoDaPolitica> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "Your session expired. Sign in again." };
  if (supportWriteError(user.support)) return { ok: false, erro: "Read-only or closed follow-up." };
  const org = await resolveActiveOrg(user);

  if (!(await isMfaEnrolled())) return { ok: true };

  const admin = createAdminClient();

  let plataformaExige: boolean | null = null;
  if (user.is_platform_admin) {
    const { data } = await admin
      .from("platform_admins")
      .select("mfa_required")
      .eq("user_id", user.id)
      .is("revoked_at", null)
      .maybeSingle();
    plataformaExige = (data?.mfa_required as boolean | undefined) ?? null;
  }

  let empresaExige = false;
  let papelMinimo: PapelMinimoDeMfa | null = null;
  if (org) {
    const { data } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", org.orgId)
      .maybeSingle();
    empresaExige = empresaExigeMfa(data?.settings);
    // A mesma regra nova do gate: com `mfa_required_min_role`, um atendente já
    // está obrigado, e obrigado não desliga o próprio fator — senão a carência …
    papelMinimo = politicaDaEmpresa(data?.settings).papelMinimo;
  }

  if (
    exigeCadastroDeMfa({
      role: org?.role,
      isPlatformAdmin: user.is_platform_admin,
      plataformaExige,
      empresaExige,
      papelMinimo,
    })
  ) {
    return {
      ok: false,
      erro: "Two-step verification is required for you in this company. Turn off the rule first.",
    };
  }

  if ((await sessionAal()) !== "aal2") {
    return {
      ok: false,
      erro: "Enter the 6-digit code before turning off verification.",
      provarCodigo: true,
    };
  }

  const supabase = await createClient();
  const { data: fatores } = await supabase.auth.mfa.listFactors();
  for (const f of fatores?.all ?? []) {
    if (f.factor_type !== "totp") continue;
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    if (error) return { ok: false, erro: "I couldn't remove verification right now." };
  }
  invalidarUsuario(user.id);
  // Sem fator, a confiança não serve para nada — e, se a pessoa religar a
  // verificação um dia, nenhum navegador antigo pode voltar dispensado em silêncio.
  await esquecerDispositivosConfiaveis(user.id);

  await audit({
    action: "security.mfa_desativada",
    actorUserId: user.id,
    organizationId: org?.orgId ?? null,
    resourceType: "user",
    resourceId: user.id,
  });

  revalidatePath("/app", "layout");
  return { ok: true };
}
