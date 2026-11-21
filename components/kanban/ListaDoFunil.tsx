"use client";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { useLeadsPaginados } from "@/hooks/kanban/useLeadsPaginados";
import { atalhosDoFunil } from "@/lib/leads/atalhos-do-card";
import type { LeadFilters } from "@/lib/kanban/filters";
import {
  type FiltroForaDaLista,
  filtrosDaLista,
  filtrosForaDaLista,
  paramsDosFiltrosDaLista,
} from "@/lib/kanban/filtros-da-lista";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { formatValorDoNegocio } from "@/lib/money";
import { rotuloDaRecorrencia } from "@/lib/leads/valor-recorrente";
import type { Lead } from "@/lib/types/leads";
import type { Pipeline, Stage } from "@/lib/kanban/types";

import { LeadDossier } from "./LeadDossier";

interface Props {
  pipelineId: string;
  /**
   * O funil inteiro. É de `settings.fields` que saem os `fieldDefs` que a ficha
   * do negócio usa — a MESMA ficha do quadro e do calendário.
   */
  pipeline: Pipeline;
  /** As etapas do quadro: é delas que sai o nome da etapa de cada linha. */
  stages: Stage[];
  /** A escolha da barra de filtros (a mesma do quadro, lida da URL). */
  filtros?: LeadFilters;
}

/** Sem barra (ou barra limpa): o funil inteiro. Fora do componente para ser estável. */
const SEM_FILTRO: LeadFilters = {};

/**
 * A VISÃO LISTA DO FUNIL (#3172, fatia 1) — a terceira aba, ao lado do Quadro e
 * do Calendário. Uma linha por negócio, paginada NO BANCO.
 */
export function ListaDoFunil({ pipelineId, pipeline: funil, stages, filtros = SEM_FILTRO }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );

  const daLista = useMemo(() => filtrosDaLista(filtros), [filtros]);
  const chaveDoFiltro = paramsDosFiltrosDaLista(daLista);
  const fora = filtrosForaDaLista(filtros);

  const [pagina, setPagina] = useState(1);
  // FILTRO NOVO É PÁGINA 1. Na página 4 de "todos", trocar para "Responsável:
  const [filtroDaPagina, setFiltroDaPagina] = useState(chaveDoFiltro);
  if (chaveDoFiltro !== filtroDaPagina) {
    setFiltroDaPagina(chaveDoFiltro);
    setPagina(1);
  }
  const [dossieId, setDossieId] = useState<string | null>(null);
  const { data, isLoading, error } = useLeadsPaginados(pipelineId, pagina, daLista);

  /** O nome do filtro como a BARRA o chama — quem leu "Tag" lá reconhece aqui. */
  const nomeDoFiltro = (f: FiltroForaDaLista): string =>
    ({
      busca: t("Search"),
      etiqueta: t("Tag"),
      atrasados: t("Overdue only"),
      motivo: t("Reason"),
      categoria: t("Category"),
    })[f];

  const leads = data?.leads ?? [];
  const leadDoDossie = leads.find((l) => l.id === dossieId) ?? null;

  const campoDefs = useMemo(
    () => camposPorEscopo(camposDoFunil(funil.settings), "negocio"),
    [funil.settings],
  );

  /**
   * A data da última atividade, no idioma de quem está lendo. `Intl` e não
   * date-fns:
   */
  const diaCurto = useMemo(
    () => new Intl.DateTimeFormat(tag, { day: "2-digit", month: "2-digit", year: "numeric" }),
    [tag],
  );

  const nomeDaEtapa = (stageId: string) => stages.find((s) => s.id === stageId)?.name ?? "—";

  /**
   * O valor ÚNICO da linha, na moeda do negócio (a organização é a reserva) e
   * sem centavos — a mesma régua da coluna de valor desde a fatia 1 da #3172.
   */
  const valorUnico = (l: Lead): string | null =>
    l.value_cents === null || l.value_cents === undefined
      ? null
      : formatValorDoNegocio(l.value_cents, l.currency ?? "BRL", { semCentavos: true });

  /** A MENSALIDADE na MESMA célula (fatia 1 da #3602), em linha própria: */
  const recorrente = (l: Lead): string | null =>
    rotuloDaRecorrencia(l.recurring_value_cents, l.recurring_period, l.currency ?? "BRL", {
      semCentavos: true,
      sufixo: t("/month"),
    });

  return (
    <div className="flex flex-1 flex-col gap-3" data-testid="lista-do-funil">
      {fora.length > 0 && (
        <div
          role="status"
          data-testid="lista-filtros-fora"
          className="rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-sm text-warning-fg"
        >
          {t("In List view, these filters don't apply yet: {filtros}. They work in Board view.").replace(
            "{filtros}",
            fora.map(nomeDoFiltro).join(", "),
          )}
        </div>
      )}
      {error ? (
        // Erro do banco NÃO vira "nenhum negócio": dizer que o funil está vazio
        // quando não se sabe ler é a resposta que o operador acredita.
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm">
          {t("I couldn't load the deals in this list.")}
        </div>
      ) : isLoading && leads.length === 0 ? (
        <div className="flex flex-1 animate-pulse items-center justify-center text-muted-foreground">
          {t("Loading…")}
        </div>
      ) : leads.length === 0 ? (
        <div className="rounded-md border p-6 text-center text-sm text-muted-foreground">
          {chaveDoFiltro ? t("No deals match this filter.") : t("No deals on this page.")}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  {t("Deal")}
                </th>
                <th scope="col" className="p-3 font-medium">
                  {t("Stage")}
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  {t("Value")}
                </th>
                <th scope="col" className="p-3 font-medium">
                  {t("Last activity")}
                </th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr
                  key={l.id}
                  className="border-t transition-colors hover:bg-muted/40"
                  data-testid={`lista-negocio-${l.id}`}
                >
                  <td className="p-3">
                    {/* O clique abre a MESMA ficha do quadro. É um botão, e não
                        a linha inteira: quem navega por teclado precisa de um
                        alvo focável por negócio. */}
                    <button
                      type="button"
                      onClick={() => setDossieId(l.id)}
                      className="text-left font-medium underline-offset-2 hover:underline"
                    >
                      {l.title}
                    </button>
                  </td>
                  <td className="p-3 text-muted-foreground">{nomeDaEtapa(l.stage_id)}</td>
                  <td className="p-3 text-right tabular-nums">
                    {valorUnico(l) ?? (recorrente(l) ? "" : "—")}
                    {recorrente(l) && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {valorUnico(l) ? "+ " : ""}
                        {recorrente(l)}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {l.last_activity_at
                      ? diaCurto.format(new Date(l.last_activity_at))
                      : t("No activity")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && (pagina > 1 || (data?.hasMore ?? false)) && (
        <div className="flex items-center justify-between text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={pagina <= 1 || isLoading}
            onClick={() => setPagina((p) => Math.max(1, p - 1))}
          >
            {t("Previous")}
          </Button>
          {/* A página ATUAL, e só ela: o "de {total}" prometia um total exato,
              que a rota parou de contar (a contagem varria o funil inteiro —
              ver o cabeçalho da rota). Chave de dicionário com placeholder,
              literal, nunca template: chave montada em runtime não existe em
              dicionário nenhum e sairia em português para quem lê espanhol. */}
          <span className="text-xs text-muted-foreground">
            {t("page {atual}").replace("{atual}", String(pagina))}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={!(data?.hasMore ?? false) || isLoading}
            onClick={() => setPagina((p) => p + 1)}
          >
            {t("Next")}
          </Button>
        </div>
      )}

      {leadDoDossie && (
        <LeadDossier
          open
          onOpenChange={(aberto) => {
            if (!aberto) setDossieId(null);
          }}
          lead={leadDoDossie}
          pipelineId={pipelineId}
          fieldDefs={campoDefs}
          stageName={nomeDaEtapa(leadDoDossie.stage_id)}
          ownerNames={ownerNames}
          // Os atalhos do card (#3487): o funil já está em mão nesta tela.
          atalhos={atalhosDoFunil(funil.settings)}
        />
      )}
    </div>
  );
}
