"use server";

/** A CHAVE DA INTELIGÊNCIA, PEDIDA ONDE ELA FALTA. */
import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/admin";
import { guardarCredencial, MENSAGEM_ASSINATURA_SO_PELO_LOGIN } from "@/lib/ai/credenciais/guardar";
import { definirPadraoDeIaDaOrganizacao } from "@/lib/ai/pontos/padrao-da-organizacao";
import { IDS_DE_PROVEDOR } from "@/lib/ai/pontos/provedores";
import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
} from "@/lib/ai/pontos/provedores-oferecidos";
import { requireOnboardingCtx, OnboardingError } from "./_shared";

export type ResultadoDaChave =
  | {
      ok: true;
      final: string;
      /**
       * O par que passou a valer para a empresa. `null` quando não deu para
       * gravar — a chave está salva do mesmo jeito, e `aviso` diz à tela o que …
       */
      padrao: { provider: string; modelo: string } | null;
      /** Por que o padrão da empresa NÃO mudou, quando não mudou. */
      aviso?: "sem_modelo_no_catalogo" | "nao_gravou";
    }
  | { ok: false; erro: string };

export async function salvarChaveDaIa(formData: FormData): Promise<ResultadoDaChave> {
  let ctx;
  try {
    ctx = await requireOnboardingCtx();
  } catch (err) {
    if (err instanceof OnboardingError) return { ok: false, erro: "Your session expired. Sign in again." };
    throw err;
  }

  // Guardar chave de provedor é ação de administrador, igual à rota REST. Quem
  // faz o onboarding é o dono, mas o papel é verificado e não presumido.
  if (ctx.role !== "admin") {
    return { ok: false, erro: "Only an administrator can register the artificial intelligence key." };
  }

  const provider = String(formData.get("provider") ?? "");
  if (!(IDS_DE_PROVEDOR as readonly string[]).includes(provider)) {
    return { ok: false, erro: "Choose which artificial intelligence service you signed up for." };
  }

  // A gravação abaixo também vira o padrão da EMPRESA: a assinatura do ChatGPT
  // não entra por aqui com o módulo `login_codex` desligado.
  if (await provedorDesligadoNaInstalacao(createAdminClient(), provider)) {
    return { ok: false, erro: MENSAGEM_PROVEDOR_DESLIGADO };
  }

  const apiKey = String(formData.get("api_key") ?? "").trim();
  if (apiKey.length < 8) {
    return { ok: false, erro: "This key looks incomplete. Paste the entire key, from beginning to end." };
  }

  // Um cliente só para as duas escritas. As duas são service role (a policy de
  // escrita de `organizations` é `orgs_write_platform_admin`, e a credencial é …
  const admin = createAdminClient();

  const r = await guardarCredencial({
    admin,
    orgId: ctx.orgId,
    userId: ctx.userId,
    provider: provider as (typeof IDS_DE_PROVEDOR)[number],
    // O nome existe para a pessoa reconhecer a chave depois, na tela de
    // credenciais — não é identificador.
    label: "Onboarding key",
    apiKey,
  });

  if (!r.ok) {
    if (r.motivo === "label_em_uso") {
      return {
        ok: false,
        erro: "A key with that name is already registered. See it under AI › Credentials.",
      };
    }
    if (r.motivo === "assinatura_so_pelo_login") return { ok: false, erro: MENSAGEM_ASSINATURA_SO_PELO_LOGIN };
    return { ok: false, erro: "We couldn't save the key right now. Try again." };
  }

  // A chave está salva. A escolha do provedor passa a valer para a empresa
  // inteira — e é AQUI, no passo em que ela foi feita, que isso se grava:
  const padrao = await definirPadraoDeIaDaOrganizacao({
    admin,
    orgId: ctx.orgId,
    actorUserId: ctx.userId,
    provider,
  });

  // O passo lê o retrato da instalação no servidor; sem invalidar, ele seguiria
  // dizendo que falta a chave que acabou de ser cadastrada — e continuaria …
  revalidatePath("/onboarding", "layout");

  // A chave salva é o desfecho principal e não pode virar erro por causa do
  // padrão da empresa:
  if (padrao.ok) {
    return { ok: true, final: r.last4, padrao: { provider: padrao.provider, modelo: padrao.modelo } };
  }
  return {
    ok: true,
    final: r.last4,
    padrao: null,
    aviso: padrao.motivo === "sem_modelo_no_catalogo" ? "sem_modelo_no_catalogo" : "nao_gravou",
  };
}
