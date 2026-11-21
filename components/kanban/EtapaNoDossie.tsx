"use client";

import { useT } from "@/hooks/i18n/useT";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Stage } from "@/lib/kanban/types";

/** Mudar a etapa SEM sair do dossiê. */
export function EtapaNoDossie({
  etapaAtual,
  etapas,
  podeMover,
  onMudar,
}: {
  etapaAtual: string;
  etapas: Pick<Stage, "id" | "name">[];
  podeMover: boolean;
  onMudar: (stageId: string) => void;
}) {
  const t = useT();
  const nomeAtual = etapas.find((e) => e.id === etapaAtual)?.name ?? "—";

  if (!podeMover || etapas.length === 0) {
    return <span className="text-text-muted">{nomeAtual}</span>;
  }

  function escolher(stageId: string) {
    if (stageId === etapaAtual) return;
    onMudar(stageId);
  }

  return (
    <span data-testid="dossie-etapa">
      <Select value={etapaAtual} onValueChange={escolher}>
        <SelectTrigger aria-label={t("Pipeline stage")} className="h-7 w-auto gap-1 px-2 text-xs" data-testid="dossie-etapa-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {etapas.map((e) => (
            <SelectItem key={e.id} value={e.id} className="text-xs">
              {e.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  );
}
