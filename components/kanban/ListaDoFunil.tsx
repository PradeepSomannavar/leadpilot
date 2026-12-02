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
  pipeline: Pipeline;
  stages: Stage[];
  filtros?: LeadFilters;
}

const WITHOUT_FILTER: LeadFilters = {};

export function ListaDoFunil({ pipelineId, pipeline: pipelineLocal, stages, filtros: filters = WITHOUT_FILTER }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );

  const ofList = useMemo(() => filtrosDaLista(filters), [filters]);
  const keyOfFilter = paramsDosFiltrosDaLista(ofList);
  const outside = filtrosForaDaLista(filters);

  const [page, setPage] = useState(1);
  const [filterOfPage, setFilterOfPage] = useState(keyOfFilter);
  if (keyOfFilter !== filterOfPage) {
    setFilterOfPage(keyOfFilter);
    setPage(1);
  }
  const [dossierId, setDossierId] = useState<string | null>(null);
  const { data, isLoading, error } = useLeadsPaginados(pipelineId, page, ofList);

  const nameOfFilter = (f: FiltroForaDaLista): string =>
    ({
      busca: t("Search"),
      etiqueta: t("Tag"),
      atrasados: t("Overdue only"),
      motivo: t("Reason"),
      categoria: t("Category"),
    })[f];

  const leads = data?.leads ?? [];
  const leadOfDossier = leads.find((l) => l.id === dossierId) ?? null;

  const fieldDefsLocal = useMemo(
    () => camposPorEscopo(camposDoFunil(pipelineLocal.settings), "negocio"),
    [pipelineLocal.settings],
  );

  const dayShort = useMemo(
    () => new Intl.DateTimeFormat(tag, { day: "2-digit", month: "2-digit", year: "numeric" }),
    [tag],
  );

  const nameOfStage = (stageId: string) => stages.find((s) => s.id === stageId)?.name ?? "—";

  const valueUnique = (l: Lead): string | null =>
    l.value_cents === null || l.value_cents === undefined
      ? null
      : formatValorDoNegocio(l.value_cents, l.currency ?? "BRL", { semCentavos: true });

  const recurring = (l: Lead): string | null =>
    rotuloDaRecorrencia(l.recurring_value_cents, l.recurring_period, l.currency ?? "BRL", {
      semCentavos: true,
      sufixo: t("/month"),
    });

  return (
    <div className="flex flex-1 flex-col gap-3" data-testid="lista-do-funil">
      {outside.length > 0 && (
        <div
          role="status"
          data-testid="lista-filtros-fora"
          className="rounded-md border border-warning-fg/30 bg-warning-bg px-3 py-2 text-sm text-warning-fg"
        >
          {t("In List view, these filters don't apply yet: {filtros}. They work in Board view.").replace(
            "{filtros}",
            outside.map(nameOfFilter).join(", "),
          )}
        </div>
      )}
      {error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-4 text-sm">
          {t("I couldn't load the deals in this list.")}
        </div>
      ) : isLoading && leads.length === 0 ? (
        <div className="flex flex-1 animate-pulse items-center justify-center text-muted-foreground">
          {t("Loading…")}
        </div>
      ) : leads.length === 0 ? (
        <div className="rounded-md border p-6 text-center text-sm text-muted-foreground">
          {keyOfFilter ? t("No deals match this filter.") : t("No deals on this page.")}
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
                    <button
                      type="button"
                      onClick={() => setDossierId(l.id)}
                      className="text-left font-medium underline-offset-2 hover:underline"
                    >
                      {l.title}
                    </button>
                  </td>
                  <td className="p-3 text-muted-foreground">{nameOfStage(l.stage_id)}</td>
                  <td className="p-3 text-right tabular-nums">
                    {valueUnique(l) ?? (recurring(l) ? "" : "—")}
                    {recurring(l) && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {valueUnique(l) ? "+ " : ""}
                        {recurring(l)}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-muted-foreground">
                    {l.last_activity_at
                      ? dayShort.format(new Date(l.last_activity_at))
                      : t("No activity")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && (page > 1 || (data?.hasMore ?? false)) && (
        <div className="flex items-center justify-between text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1 || isLoading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {t("Previous")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t("page {atual}").replace("{atual}", String(page))}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={!(data?.hasMore ?? false) || isLoading}
            onClick={() => setPage((p) => p + 1)}
          >
            {t("Next")}
          </Button>
        </div>
      )}

      {leadOfDossier && (
        <LeadDossier
          open
          onOpenChange={(openLocal) => {
            if (!openLocal) setDossierId(null);
          }}
          lead={leadOfDossier}
          pipelineId={pipelineId}
          fieldDefs={fieldDefsLocal}
          stageName={nameOfStage(leadOfDossier.stage_id)}
          ownerNames={ownerNames}
          atalhos={atalhosDoFunil(pipelineLocal.settings)}
        />
      )}
    </div>
  );
}
