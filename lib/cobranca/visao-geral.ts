/**
 * A VISÃO GERAL DO DONO em /admin/cobranca (spec da cobrança do revendedor
 * §7a, §9, §13 anti-morte). Três perguntas, sem pulso gravado — tudo derivado:
 *   - o que falta até a primeira cobrança de verdade (checklist, com o
 *     próximo passo e onde fazê-lo);
 *   - a cobrança está viva? (último aviso do provedor; última leitura
 *     bem-sucedida = max(relida_em) do MESMO conjunto que o cron relê);
 *   - o que é problema do dono (chave que parou, cobrança dupla, pagamento de
 *     assinatura cancelada, avisos que não acharam empresa).
 * Leitura que falha LANÇA: a tela não diz "tudo certo" do que não leu.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { provedorDaInstalacao } from "@/lib/cobranca/configuracao";
import { modoDoProvedor } from "@/lib/cobranca/provedores";
import { baseDeTesteDaCobranca } from "@/lib/cobranca/provedores/base-de-teste";
import { urlDoWebhookDaCobranca } from "@/lib/cobranca/url";
import type { Modo, ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { emailConfigurado } from "@/lib/email/roteador";
import { env } from "@/lib/env";
import { estadoParaTela } from "@/lib/instalacao/config";

export interface DadosDaVisaoGeral {
  provedor: ProvedorDeCobranca | null;
  modo: Modo | null;
  chaveLast4: string | null;
  urlDoWebhook: string | null;
  ultimoAvisoEm: string | null;
  ultimaLeituraEm: string | null;
  compraConcluida: boolean;
  emailPronto: boolean;
  /** Existe plano ativo marcado para o cadastro (sem ele, quem se cadastra não tem teste nem o que assinar). */
  planoDoCadastro: boolean;
  problemas: {
    credencialInvalida: number;
    cobrancaDupla: number;
    pagouCancelada: number;
    avisosComErro: number;
    /** Avisos do provedor recusados por assinatura nas últimas 24 h (segredo trocado à mão, conta errada). */
    avisosRecusados: number;
  };
}

export interface PassoDoChecklist {
  id: "chave" | "plano" | "aviso" | "compra" | "email" | "publicar";
  feito: boolean;
  titulo: string;
  comoFazer: string;
  href: string | null;
}

const CHAVE_DO_PROVEDOR: Record<ProvedorDeCobranca, string> = { stripe: "STRIPE_SECRET_KEY", asaas: "ASAAS_API_KEY" };

export async function lerVisaoGeral(admin: SupabaseClient): Promise<DadosDaVisaoGeral> {
  const provedor = await provedorDaInstalacao();
  const chaveDoCatalogo = provedor === null ? null : CHAVE_DO_PROVEDOR[provedor];
  const desde24h = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const [modo, chave, aviso, conjunto, linhas, avisosComErro, recusados, planoDoCadastro, emailPronto] = await Promise.all([
    provedor === null ? null : modoDoProvedor(provedor),
    chaveDoCatalogo === null ? null : estadoParaTela(chaveDoCatalogo, true),
    provedor === null
      ? { data: null, error: null }
      : admin
          .from("webhook_events_log")
          .select("received_at")
          .eq("provider", provedor)
          // Recusa de assinatura (Task 26) não é "aviso recebido": não marca o passo nem a saúde.
          .eq("valid_signature", true)
          .order("received_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
    admin.rpc("fn_cobranca_reconciliaveis").order("relida_em", { ascending: false, nullsFirst: false }).limit(1),
    admin.from("cobranca_assinaturas").select("estado, ultimo_erro, assinaturas_vivas, provedor").not("provedor", "is", null),
    admin
      .from("webhook_events_log")
      .select("id", { count: "exact", head: true })
      .in("provider", ["stripe", "asaas"])
      .eq("valid_signature", true)
      .in("status", ["error", "dead"]),
    admin
      .from("webhook_events_log")
      .select("id", { count: "exact", head: true })
      .in("provider", ["stripe", "asaas"])
      .eq("valid_signature", false)
      .gte("received_at", desde24h),
    admin.from("cobranca_planos").select("id").eq("padrao_no_cadastro", true).is("arquivado_em", null).limit(1).maybeSingle(),
    emailConfigurado(),
  ]);
  if (aviso.error || conjunto.error || linhas.error || avisosComErro.error || recusados.error || planoDoCadastro.error) {
    throw new Error("cobrança: visão geral ilegível");
  }
  const relidas = ((conjunto.data ?? []) as Array<{ relida_em: string | null }>)
    .map((l) => l.relida_em)
    .filter((v): v is string => v !== null)
    .sort();
  const assinaturas = (linhas.data ?? []) as Array<{ estado: string; ultimo_erro: string | null; assinaturas_vivas: number; provedor?: string | null }>;
  return {
    provedor,
    modo,
    chaveLast4: chave?.last4 ?? null,
    urlDoWebhook: urlDoWebhookDaCobranca(env.NEXT_PUBLIC_APP_URL ?? "", provedor ?? "stripe", baseDeTesteDaCobranca() !== null),
    ultimoAvisoEm: (aviso.data as { received_at: string } | null)?.received_at ?? null,
    ultimaLeituraEm: relidas.at(-1) ?? null,
    // Checkout concluído em teste grátis também conta: a Stripe só cobra quando o
    // teste acaba (14 dias por padrão), e o passo não pode ficar desmarcado até lá.
    // No Asaas, NÃO: o Assinar cria a assinatura ACTIVE sem pagamento nenhum, e o
    // clique de quem fechou a fatura sem pagar passaria por compra.
    compraConcluida: assinaturas.some(
      (a) => a.estado === "ativa" || (a.estado === "trial" && a.assinaturas_vivas > 0 && a.provedor !== "asaas"),
    ),
    emailPronto,
    planoDoCadastro: planoDoCadastro.data !== null,
    problemas: {
      credencialInvalida: assinaturas.filter((a) => a.ultimo_erro === "credencial_invalida").length,
      cobrancaDupla: assinaturas.filter((a) => a.assinaturas_vivas > 1).length,
      pagouCancelada: assinaturas.filter((a) => a.ultimo_erro === "pagamento_de_assinatura_cancelada").length,
      avisosComErro: avisosComErro.count ?? 0,
      avisosRecusados: recusados.count ?? 0,
    },
  };
}

export function montarChecklist(d: DadosDaVisaoGeral): PassoDoChecklist[] {
  const asaas = d.provedor === "asaas";
  return [
    {
      id: "chave",
      feito: d.provedor !== null && d.chaveLast4 !== null,
      titulo: "Connect your payment provider account",
      comoFazer:
        d.urlDoWebhook === null
          ? "First: your system needs to be at a public https address (e.g.: https://crm.example.com). Set up the domain with HTTPS and come back here."
          : "On the Connection tab, paste the secret test key and click Test and connect.",
      href: "/admin/cobranca?aba=conexao",
    },
    {
      id: "plano",
      feito: d.planoDoCadastro,
      titulo: "Create a plan and mark the sign-up one",
      comoFazer:
        "On the Plans tab, create the plan companies will subscribe to and click Use at sign-up. Without it, new sign-ups don't get a free trial or have anything to subscribe to.",
      href: "/admin/cobranca?aba=planos",
    },
    {
      id: "aviso",
      // Prova, não promessa: só o primeiro aviso VÁLIDO marca o passo. Na Stripe, a
      // compra concluída também (sobrevive à poda de 90 dias do arquivo de avisos);
      // no Asaas, não: a releitura do cron ativa sem aviso nenhum, e um aviso
      // cadastrado à mão com o token errado passaria por pronto.
      feito: d.ultimoAvisoEm !== null || (!asaas && d.compraConcluida),
      titulo: "Receive the first payment notification",
      comoFazer: asaas
        ? "It arrives on its own when someone subscribes or pays. If, when connecting, the system asked you to register the notification by hand in Asaas, check the URL and token there (lost the token? Connect again to generate another one). The test purchase in the next step triggers the first notification."
        : "It arrives on its own when someone pays. Make the test purchase in the next step.",
      href: asaas ? "/admin/cobranca?aba=conexao" : null,
    },
    {
      id: "compra",
      feito: d.compraConcluida,
      titulo: "Complete a test purchase",
      comoFazer:
        d.modo === "producao"
          ? "In production, make a real low-value purchase with one of your companies and cancel it afterwards — or skip this step."
          : asaas
            ? "Create a test company with another email of yours (e.g.: you+test@example.com), open the invitation in a private window, click Subscribe in Plan and billing providing a valid CPF and, in the Asaas sandbox dashboard, confirm receipt of the charge."
            : "Create a test company with another email of yours (e.g.: you+test@yourdomain.com), open the invitation in a private window, click Subscribe in Plan and billing and pay with card 4242 4242 4242 4242 (any future expiry date and any CVC).",
      href: "/admin/tenants/new",
    },
    {
      id: "email",
      feito: d.emailPronto,
      titulo: "Set up email sending",
      comoFazer: "Without email, overdue alerts only appear inside the system.",
      href: "/admin/email",
    },
    {
      id: "publicar",
      feito: d.modo === "producao",
      titulo: "Switch to the production key",
      comoFazer: asaas
        ? "When the test purchase works, paste the Asaas production key (it starts with $aact_prod_) in Connection. Until then, real customers can NOT pay."
        : "When the test purchase works, paste the production key (sk_live_ or rk_live_) in Connection. Until then, real customers can NOT pay.",
      href: "/admin/cobranca?aba=conexao",
    },
  ];
}

/** Última leitura mais velha que `horas` (7 h: o cron relê a cada 6 h). Sem leitura nenhuma, não há o que atrasar. */
export function leituraAtrasada(ultima: string | null, agora: Date, horas: number): boolean {
  return ultima !== null && agora.getTime() - Date.parse(ultima) > horas * 3_600_000;
}
