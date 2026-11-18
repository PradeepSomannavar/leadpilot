"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { FRASE_DO_EXCEDENTE } from "@/components/admin/tenants/CardDeCobranca";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { documentoDoPagador, exigeDocumento } from "@/lib/cobranca/documento";
import { formatadorDeData } from "@/lib/cobranca/fuso";
import { linkDePagamentoSeguro } from "@/lib/cobranca/link";
import { calcularAjusteProporcional } from "@/lib/cobranca/prorata";
import { abrirNoNavegador } from "@/lib/cobranca/navegar";
import type { PlanoParaTroca } from "@/lib/cobranca/painel";
import type { EstadoDaAssinatura, ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { formatCents } from "@/lib/money";

export interface PropsDasAcoes {
  estado: EstadoDaAssinatura;
  temProvedor: boolean;
  assinaturasVivas: number;
  linkDePagamento: string | null;
  cancelaNoFim: boolean;
  planosParaTroca: readonly PlanoParaTroca[];
  planoAtual: PlanoParaTroca | null;
  periodoPagoDesde: string | null;
  proximoVencimento: string | null;
  trocaPagamentoUrl: string | null;
  trocaStatus: string | null;
  instanteCalculo: string;
  /** A página recebeu `?voltou=1`: relê uma vez e dá o recado. */
  voltouDoCheckout: boolean;
  /** No hub de conta suspensa: pagar e voltar ao sistema é o único assunto. */
  noHub: boolean;
  /** IANA da empresa; o mesmo dia do painel. Ausente, o padrão. */
  fuso?: string | null;
  /** Quem cobra: o provedor da assinatura; sem ele, o da instalação (D-8). */
  provedor: ProvedorDeCobranca | null;
  /** CNPJ do cadastro, já conferido e sem máscara: pré-preenche o documento que o Asaas exige. */
  documentoDoCadastro: string | null;
}

const BASE = "/api/v1/cobranca/assinatura";
/** Código da API → frase do dicionário. Nunca a `message` do servidor, que não é traduzida. */
const FRASE_DO_ERRO: Record<string, string> = {
  rate_limited: "Too many attempts in a row. Wait a minute and try again.",
  provedor_indisponivel: "The payment provider didn't respond. Nothing changed; try again in a few minutes.",
  provedor_recusou: "The payment provider rejected the request. Talk to whoever manages the system.",
  checkout_em_preparo: "We're already generating your payment link. Wait a few seconds.",
  checkout_em_aberto: "There's an open payment link with the current plan. Complete the payment or wait for the link to expire to change plans.",
  pagamento_em_andamento: "You already have a payment in progress. Use the link to complete it.",
  sem_link_de_pagamento: "There's no open charge to pay right now. Update the card in Manage payment: the next attempt goes out on its own.",
  provedor_nao_conectado: "The system administrator hasn't connected billing yet.",
  not_found: "Your company has no billing plan.",
  documento_invalido: "Check the tax ID (CPF or CNPJ): the digits don't match.",
  documento_obrigatorio: "Enter the payer's tax ID (CPF or CNPJ).",
  documento_recusado: "The payment provider didn't accept this tax ID (CPF or CNPJ). Check the number or enter another document.",
  pagamento_pendente: "Settle the payment before changing plans.",
  pagamento_do_periodo_pendente:
    'The current monthly fee hasn\'t been paid yet. Pay in "Pay now" and change plans after the payment is confirmed (Pix: minutes; bank slip: up to 1 business day).',
  troca_em_preparo: "We're preparing the prorated adjustment. Wait a few seconds and try again.",
  troca_pendente: "Complete or wait for the prorated charge before requesting another plan change.",
  pagamento_nao_registrado: "The charge was started, but we couldn't record the payment. Try again; if there's an open charge, contact support.",
  periodo_indisponivel: "We couldn't calculate the paid period. Refresh the subscription and try again.",
};
const FRASE_GENERICA = "Couldn't complete this right now. Try again.";
type Leitura = { estado: EstadoDaAssinatura | null; assinaturas_vivas: number; org_operante: boolean };

/**
 * As ações de Plano e cobrança (spec §7b–§7f, §9). Pagar em UM clique é o que
 * recupera a receita: o link da fatura aparece sempre que existe. "Já paguei"
 * relê o provedor na hora — quem pagou volta sozinho, sem esperar ninguém.
 */
export function AcoesDaAssinatura(p: PropsDasAcoes) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const link = linkDePagamentoSeguro(p.linkDePagamento);
  const linkDoAjuste = linkDePagamentoSeguro(p.trocaPagamentoUrl);
  const [ocupado, setOcupado] = useState(false);
  const [recado, setRecado] = useState<string | null>(null);
  const [trocando, setTrocando] = useState(false);
  const [novo, setNovo] = useState(p.planosParaTroca[0]?.id ?? "");
  const [cancelando, setCancelando] = useState(false);
  const [documento, setDocumento] = useState(p.documentoDoCadastro ?? "");
  // A fatura do Asaas que o Assinar acabou de gerar: abre numa NOVA aba, por um link
  // que a pessoa clica (popup aberto depois de um await é bloqueado no Safari).
  const [fatura, setFatura] = useState<string | null>(null);
  const releu = useRef(false);
  // Falso depois do desmonte: a espera da volta do checkout para, sem setState nem router.
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);
  const dia = (v: string | null) => (v ? formatadorDeData(idioma, p.fuso ?? null, { day: "2-digit", month: "2-digit" }).format(new Date(v)) : "");
  const selecionado = p.planosParaTroca.find((plano) => plano.id === novo) ?? null;
  // A MESMA conta da cobrança (`troca.ts`), mínimo do provedor incluído: abaixo
  // dele a tela diz "na próxima renovação", que é o que o servidor faz.
  const ajusteProporcional = !p.planoAtual || !selecionado
    ? 0
    : calcularAjusteProporcional({
        precoAtualCents: p.planoAtual.preco_cents,
        precoNovoCents: selecionado.preco_cents,
        periodoPagoDesde: p.periodoPagoDesde ? new Date(p.periodoPagoDesde) : null,
        proximoVencimento: p.proximoVencimento ? new Date(p.proximoVencimento) : null,
        agora: new Date(p.instanteCalculo),
      });
  // A moeda é a do plano atual (migration 9332): a troca só oferece planos nela.
  const reais = (centavos: number) => formatCents(centavos, p.planoAtual?.moeda ?? selecionado?.moeda ?? "BRL");
  const dolares = (centavos: number) => new Intl.NumberFormat(idioma, { style: "currency", currency: "USD" }).format(centavos / 100);

  const emDivida = p.estado === "em_atraso" || p.estado === "cancelada";
  const podeAssinar = p.assinaturasVivas === 0 && p.estado !== "ativa";
  // Em atraso com assinatura viva e sem fatura pagável agora (pausada; incobrável
  // sem página): o único caminho é trocar o cartão no portal — e a tela diz isso.
  // O Asaas não tem portal: "gerenciar" seria o link da cobrança, que já é o Pagar agora.
  const temPortal = p.provedor !== "asaas";
  const soPeloPortal = temPortal && emDivida && p.temProvedor && p.assinaturasVivas > 0 && !link;
  // O Asaas só cria o cliente com CPF/CNPJ; quem já é cliente lá (reassinar) não digita de novo.
  const pedeDocumento = exigeDocumento(p.provedor, p.temProvedor);
  const documentoNormalizado = documentoDoPagador(documento);
  const documentoErrado = documento.trim() !== "" && documentoNormalizado === null;
  // A fatura do Asaas não devolve o cliente ao sistema: quem pagou o Pix volta à aba
  // que ficou aberta e relê aqui, sem esperar o cron — também no teste grátis.
  const aguardandoAsaas = p.provedor === "asaas" && (fatura !== null || (p.temProvedor && (p.estado === "trial" || link !== null)));
  // "Já paguei" só onde há o que reler: quem nunca assinou (teste que acabou) não pagou nada.
  const podeDizerQuePagou = (emDivida && p.temProvedor) || p.noHub || aguardandoAsaas || p.trocaPagamentoUrl !== null;
  const podeTrocar = p.planosParaTroca.length > 0 && (p.estado === "trial" || p.estado === "ativa") && !p.cancelaNoFim && p.trocaStatus !== "criando";
  const podeCancelar = p.temProvedor && p.assinaturasVivas > 0 && !p.cancelaNoFim && (p.estado === "ativa" || p.estado === "trial");

  async function agir(acao: () => Promise<void>) {
    setOcupado(true);
    setRecado(null);
    try {
      await acao();
    } catch (e) {
      if (e instanceof ApiError && e.code === "plan_limit_reached") {
        const excedente = (e.details?.excedente ?? {}) as Record<string, number>;
        const passos = (Object.keys(FRASE_DO_EXCEDENTE) as Array<keyof typeof FRASE_DO_EXCEDENTE>)
          .filter((r) => (excedente[r] ?? 0) > 0)
          .map((r) => t(FRASE_DO_EXCEDENTE[r]).replace("{n}", String(excedente[r])));
        setRecado([t("Current usage doesn't fit in the chosen plan. To change, first:"), ...passos].join(" "));
      } else if (e instanceof ApiError) {
        setRecado(t(FRASE_DO_ERRO[e.code] ?? FRASE_GENERICA));
      } else {
        showApiError(e);
      }
    } finally {
      if (montado.current) setOcupado(false);
    }
  }

  /** Relê o provedor. `true` = a empresa voltou a operar no hub (e já foi levada ao sistema). */
  async function reler(): Promise<boolean> {
    const { data: r } = await apiClient.post<{ data: Leitura }>(`${BASE}/sincronizar`, {});
    if (!montado.current) return true;
    if (p.noHub && r.org_operante) {
      router.push("/app");
      return true;
    }
    if (r.estado === "ativa") setRecado(t("Payment confirmed. Thank you!"));
    else if (r.estado === "trial" && r.assinaturas_vivas > 0) setRecado(t("All set: the first charge goes out at the end of the free trial."));
    else setRecado(t("We haven't detected the payment yet. If you paid by bank slip (boleto), clearance takes up to 1 business day."));
    router.refresh();
    return false;
  }

  /**
   * A volta do checkout. No hub, quem acabou de pagar não pode ver "suspensa" sem
   * retorno: relê até 3 vezes mais, a cada 30 s, dizendo que está confirmando
   * (o aviso do provedor costuma chegar em segundos; a reconciliação cura o resto).
   */
  async function confirmarNaVolta(): Promise<boolean> {
    for (let tentativa = 0; tentativa < (p.noHub ? 4 : 1); tentativa += 1) {
      if (tentativa > 0) {
        if (!montado.current) return true;
        setRecado(t("Confirming your payment…"));
        await new Promise((pronto) => setTimeout(pronto, 30_000));
        if (!montado.current) return true;
      }
      if (await reler()) return true;
    }
    return false;
  }

  useEffect(() => {
    if (!p.voltouDoCheckout || releu.current) return;
    releu.current = true;
    void agir(async () => {
      // Tira o ?voltou=1 da barra (recarregar não relê de novo) — salvo se a empresa já voltou e foi levada a /app.
      if (!(await confirmarNaVolta())) router.replace(p.noHub ? "/account-suspended" : "/app/settings/billing");
    });
    // agir/reler são recriadas a cada render; o ref garante uma leitura só.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.voltouDoCheckout]);

  const gerenciar = () =>
    void agir(async () => {
      const { data: r } = await apiClient.post<{ data: { url: string } }>(`${BASE}/gerenciar`, {});
      abrirNoNavegador(r.url);
    });

  return (
    <div className="max-w-xl space-y-3">
      {soPeloPortal && (
        <p className="text-sm">
          {t("There's no open charge to pay right now. Update the card in Manage payment: the next attempt goes out on its own.")}
        </p>
      )}
      {podeAssinar && pedeDocumento && (
        <div className="space-y-1">
          <Label htmlFor="documento-de-quem-paga">{t("Payer's tax ID (CPF or CNPJ)")}</Label>
          <Input
            id="documento-de-quem-paga"
            className="max-w-xs"
            autoComplete="off"
            value={documento}
            onChange={(e) => setDocumento(e.target.value)}
            aria-invalid={documentoErrado}
            aria-describedby="documento-de-quem-paga-ajuda"
          />
          <p id="documento-de-quem-paga-ajuda" className="text-xs text-muted-foreground">
            {documentoErrado
              ? t("Check the tax ID (CPF or CNPJ): the digits don't match.")
              : t("Goes straight to Asaas, which issues the charge to this document; it isn't stored in this system. Check it before subscribing: to change it later, talk to whoever manages the system.")}
          </p>
        </div>
      )}
      {fatura && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p>{t("Your invoice is ready. Pay by Pix, bank slip (boleto) or card.")}</p>
          <Button asChild>
            <a href={fatura} target="_blank" rel="noopener noreferrer">
              {t("Open the invoice")}
            </a>
          </Button>
        </div>
      )}
      {p.provedor === "asaas" && (fatura !== null || link !== null) && (
        <p className="text-xs text-muted-foreground">
          {t("The invoice opens in Asaas, in a new tab. After paying, come back here and click I've paid: Pix confirms in minutes; bank slip, within 1 business day.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {soPeloPortal && (
          <Button disabled={ocupado} onClick={gerenciar}>
            {t("Manage payment")}
          </Button>
        )}
        {link && (
          <Button asChild>
            <a href={link} target="_blank" rel="noopener noreferrer">
              {/* Asaas em dia: o link é a cobrança seguinte, gerada até 40 dias antes. "Pagar agora" ao lado de "Em dia" leria como dívida. */}
              {p.provedor === "asaas" && p.estado === "ativa" ? t("Pay the next monthly fee early") : t("Pay now")}
            </a>
          </Button>
        )}
        {linkDoAjuste && (
          <Button asChild variant="outline">
            <a href={linkDoAjuste} target="_blank" rel="noopener noreferrer">{t("Pay the upgrade adjustment")}</a>
          </Button>
        )}
        {podeAssinar && (
          <Button
            disabled={ocupado || (pedeDocumento && documentoNormalizado === null)}
            variant={link ? "outline" : "default"}
            onClick={() =>
              void agir(async () => {
                const corpo = {
                  ...(p.noHub ? { volta: "hub" } : {}),
                  ...(pedeDocumento && documentoNormalizado !== null ? { documento: documentoNormalizado } : {}),
                };
                const { data: r } = await apiClient.post<{ data: { url: string } }>(`${BASE}/checkout`, corpo);
                if (p.provedor !== "asaas") return abrirNoNavegador(r.url);
                // O Asaas não devolve o cliente: a fatura vai para uma aba nova e esta fica, com o "Já paguei".
                setFatura(linkDePagamentoSeguro(r.url));
                router.refresh();
              })
            }
          >
            {t(p.estado === "cancelada" ? "Subscribe again" : "Subscribe")}
          </Button>
        )}
        {podeDizerQuePagou && (
          <Button
            variant="outline"
            disabled={ocupado}
            onClick={() =>
              void agir(async () => {
                await reler();
              })
            }
          >
            {t("I've paid")}
          </Button>
        )}
        {temPortal && p.temProvedor && p.assinaturasVivas > 0 && !soPeloPortal && (
          <Button variant="outline" disabled={ocupado} onClick={gerenciar}>
            {t("Manage payment")}
          </Button>
        )}
        {podeTrocar && !trocando && (
          <Button variant="outline" disabled={ocupado} onClick={() => setTrocando(true)}>
            {t("Change plan")}
          </Button>
        )}
        {p.trocaStatus && (
          <p className="basis-full text-sm text-muted-foreground" role="status">
            {t(p.trocaStatus === "criando" ? "We're preparing the prorated adjustment. Wait a few seconds." : "There's a prorated adjustment awaiting payment. Choosing another plan cancels that adjustment.")}
          </p>
        )}
        {podeCancelar && !cancelando && (
          <Button variant="ghost" disabled={ocupado} onClick={() => setCancelando(true)}>
            {t("Cancel subscription")}
          </Button>
        )}
      </div>

      {trocando && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="novo-plano">{t("New plan")}</Label>
            <select id="novo-plano" className="h-9 rounded-md border bg-background px-2 text-sm" value={novo} onChange={(e) => setNovo(e.target.value)}>
              {p.planosParaTroca.map((plano) => (
                <option key={plano.id} value={plano.id}>
                  {plano.nome}
                </option>
              ))}
            </select>
          </div>
          </div>
          {p.planoAtual && selecionado && (
            <div className="grid gap-2 text-sm sm:grid-cols-2" aria-live="polite">
              {[p.planoAtual, selecionado].map((plano, i) => (
                <section key={plano.id} className="rounded-md bg-muted/40 p-3">
                  <h3 className="font-medium">{i === 0 ? t("Current plan") : t("New plan")}: {plano.nome}</h3>
                  <p>{reais(plano.preco_cents)} / {plano.intervalo === "ano" ? t("year") : t("month")}</p>
                  <ul className="mt-2 space-y-1 text-muted-foreground">
                    <li>{t("People")}: {plano.max_assentos ?? t("no limit")}</li>
                    <li>{t("Connected numbers")}: {plano.max_canais ?? t("no limit")}</li>
                    <li>{t("AI per month")}: {plano.teto_ia_usd_cents === null ? t("no limit") : dolares(plano.teto_ia_usd_cents)}</li>
                  </ul>
                </section>
              ))}
            </div>
          )}
          {selecionado && selecionado.preco_cents > (p.planoAtual?.preco_cents ?? 0) && (
            <p className="text-sm">
              {ajusteProporcional === null
                ? t("We couldn't calculate the prorated amount from the paid period data. No change will be made.")
                : ajusteProporcional === 0
                  ? `${t("The prorated adjustment is zero; the new plan takes effect at the next renewal")}: ${dia(p.proximoVencimento)}.`
                  : `${t("Estimated prorated adjustment for today")}: ${reais(ajusteProporcional)}. ${t("The next renewal date stays the same")}: ${dia(p.proximoVencimento)}.`}
            </p>
          )}
          {selecionado && p.planoAtual && selecionado.preco_cents <= p.planoAtual.preco_cents && (
            <p className="text-sm text-muted-foreground">{t("The chosen plan and its limits take effect at the next renewal. The current invoice keeps its amount and due date.")}</p>
          )}
          <Button
            disabled={ocupado || !novo}
            onClick={() =>
              void agir(async () => {
                const { data: r } = await apiClient.post<{ data: { quando: string; vale_a_partir_de: string | null; url_pagamento?: string | null } }>(`${BASE}/plano`, { plano_id: novo });
                setTrocando(false);
                if (r.url_pagamento) {
                  if (p.provedor === "asaas") setFatura(linkDePagamentoSeguro(r.url_pagamento));
                  else abrirNoNavegador(r.url_pagamento);
                  setRecado(t("Pay the prorated adjustment to apply the new plan. Your current limits stay until it's confirmed."));
                  return;
                }
                setRecado(
                  r.quando === "agendado" && r.vale_a_partir_de
                    ? t("The new plan applies from {data}.").replace("{data}", dia(r.vale_a_partir_de))
                    : t("Plan changed."),
                );
                router.refresh();
              })
            }
          >
            {t("Confirm change")}
          </Button>
        </div>
      )}

      {cancelando && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p>{t("You keep access until the end of the period already paid. There's no prorated refund.")}</p>
          <Button
            variant="destructive"
            disabled={ocupado}
            onClick={() =>
              void agir(async () => {
                const { data: r } = await apiClient.post<{ data: { acesso_ate: string | null } }>(`${BASE}/cancelar`, {});
                setCancelando(false);
                setRecado(t("You keep access until {data}.").replace("{data}", dia(r.acesso_ate)));
                router.refresh();
              })
            }
          >
            {t("Confirm cancellation")}
          </Button>
        </div>
      )}

      {recado && (
        <p role="status" className="text-sm">
          {recado}
        </p>
      )}
    </div>
  );
}
