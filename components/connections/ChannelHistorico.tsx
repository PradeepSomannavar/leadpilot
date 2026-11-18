"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { resumirErroDaImportacao } from "@/lib/channels/historico/resumo-do-erro";

interface Previa {
  conversas: number;
  mensagens: number;
  audios: number;
  imagens: number;
  desde: string;
  parcial: boolean;
}

type Escopo = "todos" | "so_crm";

interface Importacao {
  id: string;
  status: "previa" | "aguardando" | "rodando" | "erro" | "cancelada" | "concluida";
  dias?: number | null;
  escopo?: Escopo;
  origem?: "manual" | "queda";
  desde?: string | null;
  ate?: string | null;
  previa?: Previa | null;
  conversas_feitas?: number;
  mensagens_gravadas?: number;
  mensagens_existentes?: number;
  mensagens_ignoradas?: number;
  midias_baixadas?: number;
  midias_indisponiveis?: number;
  erro?: string | null;
}

interface Historico {
  guardar_historico: boolean;
  importacao: Importacao | null;
  /** A recuperação aberta da queda (aguardando ou rodando), à parte da manual. */
  recuperacao_da_queda?: Importacao | null;
  analise?: {
    total: number;
    pending: number;
    running: number;
    done: number;
    failed: number;
    dead: number;
    gasto_cents?: number;
  } | null;
  /**
   * A contagem e a estimativa da PRÓXIMA rodada de análise — o que o
   * administrador confirma antes de a IA ler qualquer conversa (decisão 315).
   * Ausente enquanto uma rodada está em andamento.
   */
  previa_analise?: {
    nesta_rodada: number;
    restantes: number;
    pulados_recusa: number;
    pulados_mais_novos: number;
    teto_da_rodada: number;
    estimativa_cents: number | null;
    gasto_do_mes_cents: number;
    teto_mensal_cents: number | null;
  } | null;
}

const DIAS = [30, 90, 180, 365] as const;
const PREVIA_TIMEOUT_MS = 120_000;

/** 409: outra aba (ou o cron) mudou a importação; não é o número que falhou. */
function ehConflito(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409;
}

/**
 * A importação do histórico do número (#999), no cartão da conexão.
 *
 * A tela só pede e acompanha: quem anda a importação é o cron, uma rodada por
 * minuto, por isso o GET repete a cada 10 s enquanto há algo `rodando` ou
 * `aguardando` (a manual e a da queda). A prévia é lenta (dezenas de segundos)
 * e roda sem travar o resto do cartão.
 *
 * Spec 32: o escopo "Só contatos do CRM" vem ligado por padrão. A importação da
 * queda do número nasce sempre com esse escopo; a manual escolhe aqui.
 */
export function ChannelHistorico({ channelId }: { channelId: string }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const qc = useQueryClient();
  const idDoInterruptor = useId();
  const [dias, setDias] = useState<number>(30);
  const [soCrm, setSoCrm] = useState(true);
  const [contando, setContando] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmandoAnalise, setConfirmandoAnalise] = useState(false);
  const [erroDaPrevia, setErroDaPrevia] = useState<"conflito" | "rede" | null>(null);
  const rota = `/api/v1/channel-sessions/${channelId}/historico`;
  const frase = (tipo: "conflito" | "rede") =>
    tipo === "conflito"
      ? t("The import changed while you were looking. The screen was updated with the current state.")
      : t("We couldn't reach the number right now. Try again in a moment.");
  const chave = ["channel-historico", channelId];

  const query = useQuery({
    queryKey: chave,
    queryFn: () => apiClient.get<{ data: Historico }>(rota),
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const d = q.state.data?.data;
      const analisando = (d?.analise?.pending ?? 0) + (d?.analise?.running ?? 0) > 0;
      return d?.importacao?.status === "rodando" || d?.recuperacao_da_queda || analisando ? 10_000 : false;
    },
  });

  const guardar = query.data?.data.guardar_historico;
  const imp = query.data?.data.importacao ?? null;
  const daQueda = query.data?.data.recuperacao_da_queda ?? null;
  const analise = query.data?.data.analise ?? null;
  const previaAnalise = query.data?.data.previa_analise ?? null;

  async function acao(corpo: Record<string, unknown>) {
    setBusy(true);
    try {
      await apiClient.post(rota, corpo, { timeoutMs: 20_000 });
    } catch (err) {
      toast.error(frase(ehConflito(err) ? "conflito" : "rede"));
    } finally {
      // Com sucesso ou não, a tela passa a mostrar o estado que o servidor tem.
      await qc.invalidateQueries({ queryKey: chave });
      setBusy(false);
    }
  }

  async function pedirPrevia(escopo: Escopo) {
    setContando(true);
    setErroDaPrevia(null);
    try {
      await apiClient.post(rota, { acao: "previa", dias, escopo }, { timeoutMs: PREVIA_TIMEOUT_MS });
    } catch (err) {
      setErroDaPrevia(ehConflito(err) ? "conflito" : "rede");
    } finally {
      await qc.invalidateQueries({ queryKey: chave });
      setContando(false);
    }
  }

  /** Mudar o interruptor refaz a prévia que está na tela, no escopo novo. */
  function mudarEscopo(ligado: boolean) {
    setSoCrm(ligado);
    if (imp?.status === "previa") void pedirPrevia(ligado ? "so_crm" : "todos");
  }

  if (query.isLoading) return null;
  if (query.isError) {
    return <p role="alert" className="text-[11px] text-destructive">{frase("rede")}</p>;
  }

  const titulo = <p className="text-xs font-medium">{t("Bring old conversations into support")}</p>;

  if (!guardar) {
    return (
      <div className="flex flex-col gap-1">
        {titulo}
        <p className="text-[11px] text-muted-foreground">{t("Turn on 'Keep history' and connect the number again")}</p>
      </div>
    );
  }

  const p = imp?.previa ?? null;
  const rodando = imp?.status === "rodando";
  const status = imp?.status;
  // Com a recuperação da queda aberta, a manual espera: a da queda tem a vez.
  const manualBloqueada = daQueda !== null;
  // Nova prévia: sem nada, depois de prévia (refazer), cancelada ou concluída.
  const podePedirPrevia = !rodando && status !== "erro" && !manualBloqueada;
  const numeros = p
    ? t(p.parcial
        ? "At least {conversas} conversations, {mensagens} messages, {audios} audios and {imagens} images"
        : "{conversas} conversations, {mensagens} messages, {audios} audios and {imagens} images")
        .replace("{conversas}", String(p.conversas))
        .replace("{mensagens}", String(p.mensagens))
        .replace("{audios}", String(p.audios))
        .replace("{imagens}", String(p.imagens))
    : null;
  // Centavos de DÓLAR: é a moeda de `llm_calls.cost_cents` e do teto mensal.
  const dolares = (cents: number) =>
    (cents / 100).toLocaleString(tag, { style: "currency", currency: "USD" });
  const analisando = !!analise && analise.pending + analise.running > 0;
  const falhasDaAnalise = analise ? analise.failed + analise.dead : 0;
  const puladosDaAnalise = previaAnalise ? previaAnalise.pulados_recusa + previaAnalise.pulados_mais_novos : 0;
  const formatarData = (iso: string | null | undefined) =>
    iso
      ? new Date(iso).toLocaleString(tag, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "";

  return (
    <div className="flex flex-col gap-1">
      {titulo}

      {daQueda && (
        <div className="flex flex-col gap-1 rounded-md border p-2">
          <p className="text-[11px] font-medium">
            {t("Recovering the conversations from the outage ({desde} to {ate})")
              .replace("{desde}", formatarData(daQueda.desde))
              .replace("{ate}", formatarData(daQueda.ate))}
          </p>
          {daQueda.status === "rodando" ? (
            <p className="text-[11px] text-muted-foreground">{t("Importing now.")}</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">{t("Waiting for your turn in the import queue.")}</p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("Manual import becomes available when the outage recovery finishes.")}
          </p>
        </div>
      )}

      {podePedirPrevia && (
        <div className="flex items-start gap-2">
          <Switch id={idDoInterruptor} checked={soCrm} disabled={contando || busy} onCheckedChange={mudarEscopo} />
          <div className="flex flex-col">
            <label htmlFor={idDoInterruptor} className="text-[11px] font-medium">
              {t("Only CRM contacts")}
            </label>
            <p className="text-[11px] text-muted-foreground">
              {t("Brings only the conversations of people who already have a record in the CRM, without creating new records.")}
            </p>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">{t("Period: last 30, 90, 180 or 365 days")}</p>

      {rodando && imp && (
        <>
          <p className="text-[11px]">
            {t("Importing: {feitas} of {conversas} conversations")
              .replace("{feitas}", String(imp.conversas_feitas ?? 0))
              .replace("{conversas}", String(p?.conversas ?? 0))}
          </p>
          <div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void acao({ acao: "cancelar", importacaoId: imp.id })}>
              {t("Cancel")}
            </Button>
          </div>
        </>
      )}

      {status === "erro" && imp && (
        <>
          <p role="alert" className="text-[11px] text-destructive">{t("The import stopped because of an error.")}</p>
          {imp.erro && (
            <p className="text-[11px] text-muted-foreground">
              {t("Detail: {erro}").replace("{erro}", resumirErroDaImportacao(imp.erro))}
            </p>
          )}
          {/* Erro que se repete (o mesmo chat sempre recusado) não tem saída por
              "Tentar de novo": cancelar libera o número para uma prévia nova. */}
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void acao({ acao: "retomar", importacaoId: imp.id })}>
              {t("Try again")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void acao({ acao: "cancelar", importacaoId: imp.id })}>
              {t("Cancel")}
            </Button>
          </div>
        </>
      )}

      {status === "concluida" && imp && (
        <>
          <p className="text-[11px] font-medium">{t("Import completed")}</p>
          <p className="text-[11px] text-muted-foreground">
            {t("{gravadas} messages brought in; {indisponiveis} audios or images were no longer available.")
              .replace("{gravadas}", String(imp.mensagens_gravadas ?? 0))
              .replace("{indisponiveis}", String(imp.midias_indisponiveis ?? 0))}
          </p>
          {analisando && analise && (
            <p className="text-[11px] text-muted-foreground">
              {t("Analyzing customers: {feitos} of {total}")
                .replace("{feitos}", String(analise.done))
                .replace("{total}", String(analise.total))}
            </p>
          )}
          {!analisando && analise && analise.done > 0 && (
            <div className="flex items-center gap-2">
              <p className="text-[11px] text-muted-foreground">
                {t("Analysis completed for {total} customers.").replace("{total}", String(analise.done))}
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/app/crm">{t("View opportunities")}</Link>
              </Button>
            </div>
          )}
          {!analisando && falhasDaAnalise > 0 && (
            <p role="alert" className="text-[11px] text-destructive">
              {t("{falhas} customers could not be analyzed.").replace(/\{falhas\}/g, String(falhasDaAnalise))}
            </p>
          )}
          {!analisando && analise && (analise.gasto_cents ?? 0) > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("AI spend for this analysis so far: {valor}.").replace("{valor}", dolares(analise.gasto_cents ?? 0))}
            </p>
          )}
          {!analisando && previaAnalise && previaAnalise.nesta_rodada > 0 && !confirmandoAnalise && (
            <div className="flex flex-col items-start gap-1">
              {analise && analise.total > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("{restantes} customers left to analyze.").replace(
                    "{restantes}",
                    String(previaAnalise.nesta_rodada + previaAnalise.restantes),
                  )}
                </p>
              )}
              <Button size="sm" disabled={busy} onClick={() => setConfirmandoAnalise(true)}>
                {analise && analise.total > 0 ? t("Analyze the next round") : t("Analyze profiles and opportunities")}
              </Button>
            </div>
          )}
          {!analisando && previaAnalise && previaAnalise.nesta_rodada > 0 && confirmandoAnalise && (
            <div role="group" aria-label={t("Confirm the analysis")} className="flex flex-col gap-1 rounded-md border p-2">
              <p className="text-[11px] font-medium">
                {t("The AI will read the conversation of {n} customers in this round.").replace("{n}", String(previaAnalise.nesta_rodada))}
              </p>
              {previaAnalise.restantes > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("Each round analyzes at most {teto} customers. The other {restantes} are left for the next round.")
                    .replace("{teto}", String(previaAnalise.teto_da_rodada))
                    .replace("{restantes}", String(previaAnalise.restantes))}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {previaAnalise.estimativa_cents === null
                  ? t("There's no AI spend recorded yet to estimate the cost. The limit of {teto} customers per round keeps spending in check.")
                      .replace("{teto}", String(previaAnalise.teto_da_rodada))
                  : t("Estimated cost: up to {valor}.").replace("{valor}", dolares(previaAnalise.estimativa_cents))}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {(previaAnalise.teto_mensal_cents === null
                  ? t("Comes out of the same AI balance as support. Spend this month: {gasto}.")
                  : t("Comes out of the same AI balance as support. Spend this month: {gasto} of {limite}.")
                )
                  .replace("{gasto}", dolares(previaAnalise.gasto_do_mes_cents))
                  .replace("{limite}", dolares(previaAnalise.teto_mensal_cents ?? 0))}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setConfirmandoAnalise(false);
                    void acao({
                      acao: "analisar",
                      importacaoId: imp.id,
                      clientesConfirmados: previaAnalise.nesta_rodada,
                    });
                  }}
                >
                  {t("Confirm and analyze {n} customers").replace("{n}", String(previaAnalise.nesta_rodada))}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmandoAnalise(false)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}
          {!analisando && puladosDaAnalise > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("{n} customers are left out: they declined AI support or already have newer information in the CRM.")
                .replace("{n}", String(puladosDaAnalise))}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("The analysis updates the CRM and never sends messages to the customer.")}
          </p>
        </>
      )}

      {status === "previa" && imp && numeros && (
        <>
          <p className="text-[11px]">{numeros}</p>
          <div>
            <Button
              size="sm"
              disabled={busy || contando || manualBloqueada}
              onClick={() => void acao({ acao: "importar", importacaoId: imp.id })}
            >
              {t("Import")}
            </Button>
          </div>
        </>
      )}

      {(status === "previa" || status === "rodando" || status === "erro") && (
        <>
          <p className="text-[11px] text-muted-foreground">{t("No old message will be answered by the AI or trigger automations.")}</p>
          <p className="text-[11px] text-muted-foreground">{t("Old audios and images that WhatsApp no longer keeps appear as unavailable.")}</p>
        </>
      )}

      {podePedirPrevia && (
        <div className="flex items-center gap-2">
          <select
            aria-label={t("Period: last 30, 90, 180 or 365 days")}
            className="h-8 rounded-md border bg-background px-2 text-xs"
            value={dias}
            disabled={contando}
            onChange={(e) => setDias(Number(e.target.value))}
          >
            {DIAS.map((d) => (
              <option key={d} value={d}>{t("{dias} days").replace("{dias}", String(d))}</option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={contando || busy}
            onClick={() => void pedirPrevia(soCrm ? "so_crm" : "todos")}
          >
            {contando ? t("Counting the conversations…") : t("View preview")}
          </Button>
        </div>
      )}

      {erroDaPrevia && (
        <p role="alert" className="text-[11px] text-destructive">{frase(erroDaPrevia)}</p>
      )}
    </div>
  );
}
