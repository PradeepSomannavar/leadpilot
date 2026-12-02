
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { urlDoSupabaseNoServidor } from "@/lib/supabase/url-do-servidor";


export type ConfigPublicaDoGoTrue = {

  disable_signup: boolean;
};


export async function lerConfigPublicaDoGoTrue(): Promise<ConfigPublicaDoGoTrue | null> {
  try {


    const base = urlDoSupabaseNoServidor(
      env.SUPABASE_SERVER_URL,
      env.NEXT_PUBLIC_SUPABASE_URL,
    ).replace(/\/+$/, "");
    const response = await fetch(`${base}/auth/v1/settings`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { disable_signup?: unknown };
    return typeof body.disable_signup === "boolean" ? { disable_signup: body.disable_signup } : null;
  } catch {
    return null;
  }
}

export type ResultadoDaContaDeConvite =
  | { ok: true; sessao_ativa: false }
  | {
      ok: false;

      motivo: "conta_ja_existe" | "rate_limited" | "criacao_recusada" | "email_de_confirmacao_falhou";
      detalhe?: string;
    };


export async function criarContaDeConvite(params: {
  email: string;
  password: string;
  inviteToken: string;
  fullName: string;
  emailRedirectTo: string;
}): Promise<ResultadoDaContaDeConvite> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email: params.email,
    password: params.password,
    email_confirm: false,
    user_metadata: { invite_token: params.inviteToken, full_name: params.fullName },
  });

  if (error || !data?.user) {
    const detail = error?.message ?? "no user returned";
    if (error?.status === 429) return { ok: false, motivo: "rate_limited" };


    const alreadyExists =
      error?.code === "email_exists" || /already (been )?registered|already exists/i.test(detail);
    if (alreadyExists) return { ok: false, motivo: "conta_ja_existe" };
    return { ok: false, motivo: "criacao_recusada", detalhe: detail };
  }



  const supabase = await createClient();
  const { error: resendError } = await supabase.auth.resend({
    type: "signup",
    email: params.email,
    options: { emailRedirectTo: params.emailRedirectTo },
  });

  if (resendError) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(data.user.id);
    if (deleteError) {

      logger.error("convite: não deu para desfazer a conta após falha no e-mail de confirmação", {
        user_id: data.user.id,
        detalhe: deleteError.message,
      });
    }
    return {
      ok: false,
      motivo: "email_de_confirmacao_falhou",
      detalhe: resendError.message,
    };
  }

  // `sessao_ativa: false` sempre: sem sessão daqui, a tela continua mandando a
  // pessoa para o e-mail de confirmação — que foi, de fato, enviado.
  return { ok: true, sessao_ativa: false };
}
