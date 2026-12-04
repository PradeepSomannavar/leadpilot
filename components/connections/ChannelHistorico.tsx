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

interface Preview {
  conversas: number;
  mensagens: number;
  audios: number;
  imagens: number;
  desde: string;
  parcial: boolean;
}

type Scope = "todos" | "so_crm";

interface Import {
  id: string;
  status: "previa" | "aguardando" | "rodando" | "erro" | "cancelada" | "concluida";
  dias?: number | null;
  escopo?: Scope;
  origem?: "manual" | "queda";
  desde?: string | null;
  ate?: string | null;
  previa?: Preview | null;
  conversas_feitas?: number;
  mensagens_gravadas?: number;
  mensagens_existentes?: number;
  mensagens_ignoradas?: number;
  midias_baixadas?: number;
  midias_indisponiveis?: number;
  erro?: string | null;
}

interface History {
  guardar_historico: boolean;
  importacao: Import | null;
  recuperacao_da_queda?: Import | null;
  analise?: {
    total: number;
    pending: number;
    running: number;
    done: number;
    failed: number;
    dead: number;
    gasto_cents?: number;
  } | null;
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

const DAYS = [30, 90, 180, 365] as const;
const PREVIEW_TIMEOUT_MS = 120_000;

function isConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409;
}

export function ChannelHistorico({ channelId }: { channelId: string }) {
  const t = useT();
  const tag = useTagDeIdioma();
  const qc = useQueryClient();
  const idOfSwitch = useId();
  const [days, setDays] = useState<number>(30);
  const [onlyCrm, setOnlyCrm] = useState(true);
  const [counting, setCounting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmingAnalysis, setConfirmingAnalysis] = useState(false);
  const [errorOfPreview, setErrorOfPreview] = useState<"conflito" | "rede" | null>(null);
  const route = `/api/v1/channel-sessions/${channelId}/historico`;
  const phrase = (typeLocal: "conflito" | "rede") =>
    typeLocal === "conflito"
      ? t("The import changed while you were looking. The screen was updated with the current state.")
      : t("We couldn't reach the number right now. Try again in a moment.");
  const keyLocal = ["channel-historico", channelId];

  const query = useQuery({
    queryKey: keyLocal,
    queryFn: () => apiClient.get<{ data: History }>(route),
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const d = q.state.data?.data;
      const analyzing = (d?.analise?.pending ?? 0) + (d?.analise?.running ?? 0) > 0;
      return d?.importacao?.status === "rodando" || d?.recuperacao_da_queda || analyzing ? 10_000 : false;
    },
  });

  const store = query.data?.data.guardar_historico;
  const imp = query.data?.data.importacao ?? null;
  const ofDrop = query.data?.data.recuperacao_da_queda ?? null;
  const analysis = query.data?.data.analise ?? null;
  const previewAnalysis = query.data?.data.previa_analise ?? null;

  async function action(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await apiClient.post(route, body, { timeoutMs: 20_000 });
    } catch (err) {
      toast.error(phrase(isConflict(err) ? "conflito" : "rede"));
    } finally {
      await qc.invalidateQueries({ queryKey: keyLocal });
      setBusy(false);
    }
  }

  async function requestPreview(scope: Scope) {
    setCounting(true);
    setErrorOfPreview(null);
    try {
      await apiClient.post(route, { acao: "previa", dias: days, escopo: scope }, { timeoutMs: PREVIEW_TIMEOUT_MS });
    } catch (err) {
      setErrorOfPreview(isConflict(err) ? "conflito" : "rede");
    } finally {
      await qc.invalidateQueries({ queryKey: keyLocal });
      setCounting(false);
    }
  }

  function changeScope(enabled: boolean) {
    setOnlyCrm(enabled);
    if (imp?.status === "previa") void requestPreview(enabled ? "so_crm" : "todos");
  }

  if (query.isLoading) return null;
  if (query.isError) {
    return <p role="alert" className="text-[11px] text-destructive">{phrase("rede")}</p>;
  }

  const title = <p className="text-xs font-medium">{t("Bring old conversations into support")}</p>;

  if (!store) {
    return (
      <div className="flex flex-col gap-1">
        {title}
        <p className="text-[11px] text-muted-foreground">{t("Turn on 'Keep history' and connect the number again")}</p>
      </div>
    );
  }

  const p = imp?.previa ?? null;
  const runningLocal = imp?.status === "rodando";
  const status = imp?.status;
  const manualBlocked = ofDrop !== null;
  const canRequestPreview = !runningLocal && status !== "erro" && !manualBlocked;
  const numbers = p
    ? t(p.parcial
        ? "At least {conversas} conversations, {mensagens} messages, {audios} audios and {imagens} images"
        : "{conversas} conversations, {mensagens} messages, {audios} audios and {imagens} images")
        .replace("{conversas}", String(p.conversas))
        .replace("{mensagens}", String(p.mensagens))
        .replace("{audios}", String(p.audios))
        .replace("{imagens}", String(p.imagens))
    : null;
  const dollars = (cents: number) =>
    (cents / 100).toLocaleString(tag, { style: "currency", currency: "USD" });
  const analyzingLocal = !!analysis && analysis.pending + analysis.running > 0;
  const failuresOfAnalysis = analysis ? analysis.failed + analysis.dead : 0;
  const skippedItemsOfAnalysis = previewAnalysis ? previewAnalysis.pulados_recusa + previewAnalysis.pulados_mais_novos : 0;
  const formatData = (iso: string | null | undefined) =>
    iso
      ? new Date(iso).toLocaleString(tag, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "";

  return (
    <div className="flex flex-col gap-1">
      {title}

      {ofDrop && (
        <div className="flex flex-col gap-1 rounded-md border p-2">
          <p className="text-[11px] font-medium">
            {t("Recovering the conversations from the outage ({desde} to {ate})")
              .replace("{desde}", formatData(ofDrop.desde))
              .replace("{ate}", formatData(ofDrop.ate))}
          </p>
          {ofDrop.status === "rodando" ? (
            <p className="text-[11px] text-muted-foreground">{t("Importing now.")}</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">{t("Waiting for your turn in the import queue.")}</p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("Manual import becomes available when the outage recovery finishes.")}
          </p>
        </div>
      )}

      {canRequestPreview && (
        <div className="flex items-start gap-2">
          <Switch id={idOfSwitch} checked={onlyCrm} disabled={counting || busy} onCheckedChange={changeScope} />
          <div className="flex flex-col">
            <label htmlFor={idOfSwitch} className="text-[11px] font-medium">
              {t("Only CRM contacts")}
            </label>
            <p className="text-[11px] text-muted-foreground">
              {t("Brings only the conversations of people who already have a record in the CRM, without creating new records.")}
            </p>
          </div>
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">{t("Period: last 30, 90, 180 or 365 days")}</p>

      {runningLocal && imp && (
        <>
          <p className="text-[11px]">
            {t("Importing: {feitas} of {conversas} conversations")
              .replace("{feitas}", String(imp.conversas_feitas ?? 0))
              .replace("{conversas}", String(p?.conversas ?? 0))}
          </p>
          <div>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void action({ acao: "cancelar", importacaoId: imp.id })}>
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
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void action({ acao: "retomar", importacaoId: imp.id })}>
              {t("Try again")}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action({ acao: "cancelar", importacaoId: imp.id })}>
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
          {analyzingLocal && analysis && (
            <p className="text-[11px] text-muted-foreground">
              {t("Analyzing customers: {feitos} of {total}")
                .replace("{feitos}", String(analysis.done))
                .replace("{total}", String(analysis.total))}
            </p>
          )}
          {!analyzingLocal && analysis && analysis.done > 0 && (
            <div className="flex items-center gap-2">
              <p className="text-[11px] text-muted-foreground">
                {t("Analysis completed for {total} customers.").replace("{total}", String(analysis.done))}
              </p>
              <Button asChild size="sm" variant="outline">
                <Link href="/app/crm">{t("View opportunities")}</Link>
              </Button>
            </div>
          )}
          {!analyzingLocal && failuresOfAnalysis > 0 && (
            <p role="alert" className="text-[11px] text-destructive">
              {t("{falhas} customers could not be analyzed.").replace(/\{falhas\}/g, String(failuresOfAnalysis))}
            </p>
          )}
          {!analyzingLocal && analysis && (analysis.gasto_cents ?? 0) > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("AI spend for this analysis so far: {valor}.").replace("{valor}", dollars(analysis.gasto_cents ?? 0))}
            </p>
          )}
          {!analyzingLocal && previewAnalysis && previewAnalysis.nesta_rodada > 0 && !confirmingAnalysis && (
            <div className="flex flex-col items-start gap-1">
              {analysis && analysis.total > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("{restantes} customers left to analyze.").replace(
                    "{restantes}",
                    String(previewAnalysis.nesta_rodada + previewAnalysis.restantes),
                  )}
                </p>
              )}
              <Button size="sm" disabled={busy} onClick={() => setConfirmingAnalysis(true)}>
                {analysis && analysis.total > 0 ? t("Analyze the next round") : t("Analyze profiles and opportunities")}
              </Button>
            </div>
          )}
          {!analyzingLocal && previewAnalysis && previewAnalysis.nesta_rodada > 0 && confirmingAnalysis && (
            <div role="group" aria-label={t("Confirm the analysis")} className="flex flex-col gap-1 rounded-md border p-2">
              <p className="text-[11px] font-medium">
                {t("The AI will read the conversation of {n} customers in this round.").replace("{n}", String(previewAnalysis.nesta_rodada))}
              </p>
              {previewAnalysis.restantes > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {t("Each round analyzes at most {teto} customers. The other {restantes} are left for the next round.")
                    .replace("{teto}", String(previewAnalysis.teto_da_rodada))
                    .replace("{restantes}", String(previewAnalysis.restantes))}
                </p>
              )}
              <p className="text-[11px] text-muted-foreground">
                {previewAnalysis.estimativa_cents === null
                  ? t("There's no AI spend recorded yet to estimate the cost. The limit of {teto} customers per round keeps spending in check.")
                      .replace("{teto}", String(previewAnalysis.teto_da_rodada))
                  : t("Estimated cost: up to {valor}.").replace("{valor}", dollars(previewAnalysis.estimativa_cents))}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {(previewAnalysis.teto_mensal_cents === null
                  ? t("Comes out of the same AI balance as support. Spend this month: {gasto}.")
                  : t("Comes out of the same AI balance as support. Spend this month: {gasto} of {limite}.")
                )
                  .replace("{gasto}", dollars(previewAnalysis.gasto_do_mes_cents))
                  .replace("{limite}", dollars(previewAnalysis.teto_mensal_cents ?? 0))}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setConfirmingAnalysis(false);
                    void action({
                      acao: "analisar",
                      importacaoId: imp.id,
                      clientesConfirmados: previewAnalysis.nesta_rodada,
                    });
                  }}
                >
                  {t("Confirm and analyze {n} customers").replace("{n}", String(previewAnalysis.nesta_rodada))}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmingAnalysis(false)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}
          {!analyzingLocal && skippedItemsOfAnalysis > 0 && (
            <p className="text-[11px] text-muted-foreground">
              {t("{n} customers are left out: they declined AI support or already have newer information in the CRM.")
                .replace("{n}", String(skippedItemsOfAnalysis))}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("The analysis updates the CRM and never sends messages to the customer.")}
          </p>
        </>
      )}

      {status === "previa" && imp && numbers && (
        <>
          <p className="text-[11px]">{numbers}</p>
          <div>
            <Button
              size="sm"
              disabled={busy || counting || manualBlocked}
              onClick={() => void action({ acao: "importar", importacaoId: imp.id })}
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

      {canRequestPreview && (
        <div className="flex items-center gap-2">
          <select
            aria-label={t("Period: last 30, 90, 180 or 365 days")}
            className="h-8 rounded-md border bg-background px-2 text-xs"
            value={days}
            disabled={counting}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {DAYS.map((d) => (
              <option key={d} value={d}>{t("{dias} days").replace("{dias}", String(d))}</option>
            ))}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={counting || busy}
            onClick={() => void requestPreview(onlyCrm ? "so_crm" : "todos")}
          >
            {counting ? t("Counting the conversations…") : t("View preview")}
          </Button>
        </div>
      )}

      {errorOfPreview && (
        <p role="alert" className="text-[11px] text-destructive">{phrase(errorOfPreview)}</p>
      )}
    </div>
  );
}
