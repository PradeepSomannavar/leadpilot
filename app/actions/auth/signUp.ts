"use server";

import { headers } from "next/headers";

import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { cadastroExigeEscolhaDePlano, lerPlanosDoCadastro } from "@/lib/cobranca/cadastro";
import { criarIntencaoDeContratacao } from "@/lib/cobranca/intencao-assinada";
import {
  signupSchema,
  signupComConviteSchema,
  type SignupInput,
  type SignupComConviteInput,
} from "@/lib/auth/schemas";
import { verifyInviteToken } from "@/lib/auth/invite-token";
import { criarContaDeConvite, lerConfigPublicaDoGoTrue } from "@/lib/auth/convite-no-gotrue";
import { modoDeCadastro } from "@/lib/auth/politica-de-cadastro";
import { audit, hashEmail } from "@/lib/audit";
import { authRateLimited, AUTH_LIMITS } from "@/lib/auth/rate-limit";
import { env } from "@/lib/env";
import {
  CHAVE_FUSO_DO_CADASTRO,
  CHAVE_IDIOMA_DO_CADASTRO,
  pistasParaGuardar,
} from "@/lib/auth/perfil-da-empresa-nova";

/** As pistas saneadas, nas chaves que o provisionamento lê. */
function metadadosDasPistas(pistas: { idioma?: string; fuso?: string } | undefined): Record<string, string> {
  const limpas = pistasParaGuardar(pistas ?? {});
  return {
    ...(limpas.idioma ? { [CHAVE_IDIOMA_DO_CADASTRO]: limpas.idioma } : {}),
    ...(limpas.fuso ? { [CHAVE_FUSO_DO_CADASTRO]: limpas.fuso } : {}),
  };
}

export type SignUpResult =
  | {
      ok: true;
      /**
       * O provedor de auth JÁ abriu a sessão neste `signUp()` — quer dizer,
       * "Confirm email" está DESLIGADO nele e não vai existir link nenhum para …
       */
      sessao_ativa: boolean;
    }
  | {
      ok: false;
      /**
       * `somente_convite`: a instalação está em modo `so_convite` e esta
       * tentativa não trouxe convite válido.
       */
      error:
        | "validation_error"
        | "rate_limited"
        | "signup_failed"
        | "somente_convite"
        | "conta_ja_existe"
        | "email_indisponivel";
      details?: Record<string, unknown>;
    };

/**
 * Signup self-service: cria o usuário no GoTrue e dispara o e-mail de
 * confirmação.
 */
export async function signUp(
  input: SignupInput | SignupComConviteInput,
  /** Token de convite, quando a conta está sendo criada para ACEITAR um convite. */
  inviteToken?: string,
  /** O idioma em que a tela de cadastro foi desenhada e o fuso do navegador. */
  pistas?: { idioma?: string; fuso?: string },
): Promise<SignUpResult> {
  const temConvite = typeof inviteToken === "string" && inviteToken.trim() !== "";
  const parsed = temConvite
    ? signupComConviteSchema.safeParse(input)
    : signupSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "validation_error",
      details: parsed.error.flatten().fieldErrors,
    };
  }

  const hdrs = await headers();
  const origin = hdrs.get("origin") ?? env.NEXT_PUBLIC_APP_URL;
  const requestId = hdrs.get("x-request-id");
  const ip = ipDoCliente(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  // Criar conta é fluxo raro por pessoa: teto baixo por IP evita fábrica de
  // organizações (cada signup provisiona tenant). Issue #64.
  if (await authRateLimited("signup", null, AUTH_LIMITS.signup)) {
    return { ok: false, error: "rate_limited" };
  }

  // Só vira convite se o token verificar E for para este e-mail.
  let convite: string | null = null;
  if (temConvite && inviteToken) {
    const payload = verifyInviteToken(inviteToken);
    if (!payload) {
      return { ok: false, error: "validation_error", details: { invite: ["convite_invalido"] } };
    }
    if (payload.email.trim().toLowerCase() !== parsed.data.email.trim().toLowerCase()) {
      return { ok: false, error: "validation_error", details: { invite: ["email_divergente"] } };
    }
    convite = inviteToken;
  }

  // A tela também recusa, mas a tela é adulterável: esta action é chamável
  // direto, e sem esta guarda o modo `so_convite` seria decoração.
  if (convite === null && (await modoDeCadastro()) === "so_convite") {
    await audit({
      action: "auth.signup_failed",
      metadata: { email_hash: hashEmail(parsed.data.email), reason: "somente_convite" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: false, error: "somente_convite" };
  }

  const planoEscolhido = !convite && "cobranca_plan_id" in parsed.data ? parsed.data.cobranca_plan_id : undefined;
  let planoDaContratacao: string | null = null;
  if (!convite) {
    const admin = createAdminClient();
    if (await moduloLigado(admin, "cobranca")) {
      // Recusa ANTES de criar a conta no GoTrue o que o gatilho da 0679 recusaria
      // depois — senão o usuário ficaria órfão, sem organização.
      const planos = await lerPlanosDoCadastro(admin);
      if (planoEscolhido) {
        if (!planos?.oferecidos.some((p) => p.id === planoEscolhido)) {
          return { ok: false, error: "validation_error", details: { cobranca_plan_id: ["plano_indisponivel"] } };
        }
      } else if (!planos || cadastroExigeEscolhaDePlano(planos)) {
        return { ok: false, error: "validation_error", details: { cobranca_plan_id: ["plano_obrigatorio"] } };
      }
      if ("continuar_pagamento" in parsed.data && parsed.data.continuar_pagamento === true && planoEscolhido) {
        const oferecido = planos?.oferecidos.find((p) => p.id === planoEscolhido);
        if (oferecido?.trial_dias === 0) planoDaContratacao = oferecido.id;
      }
    }
  }

  // Com `disable_signup` ligado no GoTrue — é o que fecha `POST /auth/v1/signup`
  // para quem tem a anon key do navegador, o buraco que esta issue abre — o …
  if (convite !== null && (await lerConfigPublicaDoGoTrue())?.disable_signup === true) {
    const criada = await criarContaDeConvite({
      email: parsed.data.email,
      password: parsed.data.password,
      inviteToken: convite,
      fullName: (parsed.data as SignupComConviteInput).full_name,
      emailRedirectTo: `${origin}/auth/confirm?type=signup`,
    });

    if (!criada.ok) {
      await audit({
        action: "auth.signup_failed",
        metadata: {
          email_hash: hashEmail(parsed.data.email),
          // Mesmos motivos do caminho de baixo, para a trilha continuar
          // distinguível sem mapa novo:
          reason: criada.motivo === "conta_ja_existe" ? "conta_ja_existe_com_convite" : criada.motivo,
          detalhe: criada.detalhe ?? null,
          via: "admin_convite",
        },
        requestId,
        ip,
        userAgent,
      });
      if (criada.motivo === "conta_ja_existe") return { ok: false, error: "conta_ja_existe" };
      if (criada.motivo === "rate_limited") return { ok: false, error: "rate_limited" };
      if (criada.motivo === "email_de_confirmacao_falhou") return { ok: false, error: "email_indisponivel" };
      return { ok: false, error: "signup_failed" };
    }

    await audit({
      action: "auth.signup_requested",
      metadata: { email_hash: hashEmail(parsed.data.email), via: "admin_convite" },
      requestId,
      ip,
      userAgent,
    });
    return { ok: true, sessao_ativa: criada.sessao_ativa };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Ver comentário equivalente em requestPasswordReset.ts: ?type=signup
      // sobrevive ao redirect do GoTrue e é o que distingue este fluxo do de …
      emailRedirectTo: `${origin}/auth/confirm?type=signup`,
      // O convite é revalidado no servidor mesmo tendo sido validado ao montar
      // a tela:
      data: convite
        ? {
            invite_token: convite,
            full_name: (parsed.data as SignupComConviteInput).full_name,
          }
        : {
            org_name: (parsed.data as SignupInput).org_name,
            ...(planoEscolhido ? { cobranca_plan_id: planoEscolhido } : {}),
            ...metadadosDasPistas(pistas),
          },
    },
  });

  if (error) {
    if (error.status === 429) return { ok: false, error: "rate_limited" };

    // Medido em produção em 2026-09-10: quem foi revogado e recebeu convite
    // novo chega aqui, porque já tem conta.
    const jaExiste = /already\s*registered|already\s*exists/i.test(error.message);
    if (jaExiste && convite !== null) {
      await audit({
        action: "auth.signup_failed",
        metadata: {
          email_hash: hashEmail(parsed.data.email),
          reason: "conta_ja_existe_com_convite",
        },
        requestId,
        ip,
        userAgent,
      });
      return { ok: false, error: "conta_ja_existe" };
    }

    await audit({
      action: "auth.signup_failed",
      metadata: {
        email_hash: hashEmail(parsed.data.email),
        reason: error.message,
      },
      requestId,
      ip,
      userAgent,
    });
    // Medido numa VPS v1.85.0: GoTrue sem SMTP devolve 500 "Error sending
    // confirmation email", e a tela mandava "Tente novamente" — seis vezes na …
    if (/error sending/i.test(error.message)) return { ok: false, error: "email_indisponivel" };
    return { ok: false, error: "signup_failed" };
  }

  await audit({
    action: "auth.signup_requested",
    actorUserId: data.user?.id ?? null,
    metadata: {
      email_hash: hashEmail(parsed.data.email),
      // identities=[] é resposta ofuscada de conta existente, sem autorização
      // para registrar intenção em nome daquela pessoa.
      ...(planoDaContratacao && (data.user?.identities?.length ?? 0) > 0
        ? { contratacao: criarIntencaoDeContratacao(data.user!.id, planoDaContratacao) }
        : {}),
    },
    requestId,
    ip,
    userAgent,
  });

  // `data.session` é o único sinal confiável de que o provedor não vai mandar
  // e-mail nenhum:
  return { ok: true, sessao_ativa: data.session !== null };
}
