"use client";
import { Droppable } from "@hello-pangea/dnd";
import { useRef, useState, type CSSProperties } from "react";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";
import { buildCardInput } from "@/lib/kanban/card-state";
import { intervaloDaColuna } from "@/lib/kanban/selecao";
import { formatSomaPorMoeda, formatValorDoNegocio, MOEDA_PADRAO, somaPorMoeda } from "@/lib/money";
import { KanbanCard, type GestoDeSelecao } from "./KanbanCard";

interface StageColumnProps {
  stage: Stage;
  leads: Lead[];
  pipelineId: string;
  ownerNames?: Map<string, string | null>;
  coolingIds?: Set<string>;
  reactivations?: Map<string, { proposalId: string; expiresAt: string }>;
  canonicalTags?: string[];
  selectedLeadIds?: Set<string>;
  pulses?: Map<string, number>;
  onSelectMany?: (leadIds: string[], mark: boolean) => void;
  onOpen?: (leadId: string) => void;
  etapas?: Stage[];
  onMoverPara?: (lead: Lead, stageId: string) => void;
  podeRenomear?: boolean;
  onRenomear?: (nameLocal: string) => void;
  denso?: boolean;
  somenteLeitura?: boolean;
}

export function StageColumn({
  stage,
  leads,
  pipelineId,
  ownerNames,
  coolingIds,
  reactivations,
  canonicalTags,
  selectedLeadIds,
  pulses,
  onSelectMany,
  onOpen,
  etapas: stages,
  onMoverPara: onMoveTo,
  podeRenomear: canRename = false,
  onRenomear: onRename,
  denso: dense = false,
  somenteLeitura: onlyRead = false,
}: StageColumnProps) {
  const t = useT();
  const currencyOfLead = (l: Lead) => l.currency ?? MOEDA_PADRAO;
  const totals = somaPorMoeda(leads, (l) => l.value_cents, currencyOfLead);
  const first = [
    ...somaPorMoeda(leads, (l) => (l.value_cents == null ? null : 1), currencyOfLead),
  ].sort(([ma, inLocal], [mb, nb]) => nb - inLocal || ma.localeCompare(mb))[0]?.[0];
  const hasTotal = [...totals.values()].some((cents) => cents > 0);

  const probOfColumn = stage.is_won ? 100 : stage.is_lost ? 0 : (stage.win_probability ?? null);
  const weighted =
    probOfColumn === null
      ? null
      : somaPorMoeda(
          leads,
          (l) => (l.value_cents == null ? null : Math.round((l.value_cents * probOfColumn) / 100)),
          currencyOfLead,
        );

  const idsVisibleItems = leads.map((l) => l.id);
  const selectedItemsHere = idsVisibleItems.filter((id) => selectedLeadIds?.has(id)).length;
  const allSelectedItems = idsVisibleItems.length > 0 && selectedItemsHere === idsVisibleItems.length;

  const anchor = useRef<string | null>(null);

  const onSelectLocal = (leadId: string, gesture: GestoDeSelecao) => {
    if (gesture === "intervalo") {
      const banner = intervaloDaColuna(idsVisibleItems, anchor.current, leadId);
      anchor.current = leadId;
      onSelectMany?.(banner, true);
      return;
    }
    anchor.current = leadId;
    onSelectMany?.([leadId], !selectedLeadIds?.has(leadId));
  };

  const toggleStage = () => {
    anchor.current = null;
    onSelectMany?.(idsVisibleItems, !allSelectedItems);
  };
  const accentStyle: CSSProperties | undefined = stage.color
    ? { backgroundColor: stage.color }
    : undefined;

  return (
    <div
      className="bg-surface-elevated/40 flex min-h-full w-[85vw] max-w-80 shrink-0 snap-center flex-col rounded-lg border border-border md:w-80"
      data-etapa-do-quadro={stage.id}
    >
      <div
        className="sticky top-0 z-10 -mx-px -mt-px rounded-t-lg border-x border-t border-border bg-background"
        data-cabecalho-da-etapa
      >
        <div className="bg-surface-elevated/40 rounded-t-lg">
          <div className="group/etapa flex items-center gap-2 border-b border-border px-3 py-2.5">
            {!onlyRead && (
              <input
                type="checkbox"
                checked={allSelectedItems}
                ref={(el) => {
                  if (el) el.indeterminate = selectedItemsHere > 0 && !allSelectedItems;
                }}
                disabled={idsVisibleItems.length === 0}
                onChange={toggleStage}
                aria-label={
                  allSelectedItems
                    ? `${t("Deselect all in")} ${stage.name}`
                    : `${t("Select all in")} ${stage.name}`
                }
                className={cn(
                  "h-4 w-4 shrink-0 cursor-pointer accent-accent transition-opacity",
                  "focus:opacity-100 disabled:cursor-default",
                  selectedItemsHere > 0
                    ? "opacity-100"
                    : "opacity-0 group-hover/etapa:opacity-100 pointer-coarse:opacity-100",
                )}
              />
            )}
            <span
              className={cn("h-2 w-2 rounded-full", !stage.color && "bg-text-muted/40")}
              style={accentStyle}
              aria-hidden
            />
            {canRename && onRename ? (
              <h2 className="flex min-w-0 flex-1">
                <NameOfStageInBoard key={stage.name} nome={stage.name} onConfirmar={onRename} />
              </h2>
            ) : (
              <h2 className="flex-1 truncate text-sm font-semibold text-text">{stage.name}</h2>
            )}
            <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-text-muted tabular-nums">
              {selectedItemsHere > 0 ? `${selectedItemsHere}/${leads.length}` : leads.length}
            </span>
          </div>

          {hasTotal && (
            <div className="border-b border-border px-3 py-1.5 text-[11px] text-text-muted tabular-nums">
              {formatSomaPorMoeda(totals, formatValorDoNegocio, { primeira: first })}
              {weighted !== null && (
                <span className="ml-2">
                  · {t("weighted")}{" "}
                  {formatSomaPorMoeda(weighted, formatValorDoNegocio, { primeira: first })}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <Droppable droppableId={stage.id} type="LEAD">
        {(provided, snapshot) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className={cn(
              "flex flex-1 flex-col gap-2 p-2 transition-colors",
              snapshot.isDraggingOver && "bg-accent/5",
            )}
          >
            {leads.map((lead, idx) => (
              <KanbanCard
                key={lead.id}
                card={buildCardInput(lead, {
                  stageName: stage.name,
                  ownerNames,
                  coolingIds,
                  reactivations,
                  canonicalTags,
                })}
                lead={lead}
                index={idx}
                pipelineId={pipelineId}
                isSelected={selectedLeadIds?.has(lead.id)}
                isSelecting={(selectedLeadIds?.size ?? 0) > 0}
                pulseCount={pulses?.get(lead.id) ?? 0}
                onSelect={onlyRead ? undefined : onSelectLocal}
                onOpen={onlyRead ? undefined : onOpen}
                etapas={stages}
                onMoverPara={onMoveTo}
                denso={dense}
                somenteLeitura={onlyRead}
              />
            ))}
            {provided.placeholder}
            {leads.length === 0 && !snapshot.isDraggingOver && (
              <div className="flex h-20 items-center justify-center text-[11px] text-text-muted">
                {t("empty")}
              </div>
            )}
          </div>
        )}
      </Droppable>
    </div>
  );
}

function NameOfStageInBoard({
  nome: nameLocal2,
  onConfirmar: onConfirm,
}: {
  nome: string;
  onConfirmar: (nameLocal3: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(nameLocal2);
  const canceled = useRef(false);

  function confirm() {
    const clean = draft.trim();
    if (canceled.current || !clean || clean === nameLocal2) {
      canceled.current = false;
      setDraft(nameLocal2);
      return;
    }
    onConfirm(clean);
  }

  return (
    <input
      value={draft}
      maxLength={80}
      aria-label={`${t("Stage name")} «${nameLocal2}»`}
      data-testid="nome-etapa-quadro"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={confirm}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          canceled.current = true;
          e.currentTarget.blur();
        }
      }}
      className="min-w-0 flex-1 truncate rounded-sm bg-transparent px-1 py-0.5 text-sm font-semibold text-text outline-hidden hover:bg-surface focus:bg-surface"
    />
  );
}
