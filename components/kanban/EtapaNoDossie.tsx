"use client";

import { useT } from "@/hooks/i18n/useT";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Stage } from "@/lib/kanban/types";

export function EtapaNoDossie({
  etapaAtual: stageCurrent,
  etapas: stages,
  podeMover: canMove,
  onMudar: onChange,
}: {
  etapaAtual: string;
  etapas: Pick<Stage, "id" | "name">[];
  podeMover: boolean;
  onMudar: (stageId: string) => void;
}) {
  const t = useT();
  const nameCurrent = stages.find((e) => e.id === stageCurrent)?.name ?? "—";

  if (!canMove || stages.length === 0) {
    return <span className="text-text-muted">{nameCurrent}</span>;
  }

  function choose(stageId: string) {
    if (stageId === stageCurrent) return;
    onChange(stageId);
  }

  return (
    <span data-testid="dossie-etapa">
      <Select value={stageCurrent} onValueChange={choose}>
        <SelectTrigger aria-label={t("Pipeline stage")} className="h-7 w-auto gap-1 px-2 text-xs" data-testid="dossie-etapa-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {stages.map((e) => (
            <SelectItem key={e.id} value={e.id} className="text-xs">
              {e.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  );
}
