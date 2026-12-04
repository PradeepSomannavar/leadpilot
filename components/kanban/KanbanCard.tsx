"use client";
import { Draggable } from "@hello-pangea/dnd";
import type { MouseEvent } from "react";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import { formatValorDoNegocio, MOEDA_PADRAO } from "@/lib/money";
import { rotuloDaRecorrencia } from "@/lib/leads/valor-recorrente";
import type { Lead } from "@/lib/types/leads";
import type { Stage } from "@/lib/kanban/types";
import { resolveCardState, stageAgeLabel, type CardInput } from "@/lib/kanban/card-state";
import { KanbanCardActions } from "./KanbanCardActions";
import { NextActionSlot } from "./NextActionSlot";
import { ReactivationSlot } from "./ReactivationSlot";
import { ConversaSlot } from "./ConversaSlot";
import { ScoreSlot } from "./ScoreSlot";
import { OwnerBadge } from "./OwnerBadge";
import { ContatoNoCard } from "./ContatoNoCard";
import { ArquivosNoCard } from "./ArquivosNoCard";
import { TarefasNoCard } from "./TarefasNoCard";

export type GestoDeSelecao = "alterna" | "intervalo";

interface KanbanCardProps {
  card: CardInput;
  lead: Lead;
  index: number;
  pipelineId: string;
  isSelected?: boolean;
  isSelecting?: boolean;
  pulseCount?: number;
  onSelect?: (leadId: string, gesture: GestoDeSelecao) => void;
  onOpen?: (leadId: string) => void;
  etapas?: Stage[];
  onMoverPara?: (lead: Lead, stageId: string) => void;
  denso?: boolean;
  somenteLeitura?: boolean;
}

function formatValue(cents: number | null, currency: string | null): string | null {
  if (cents == null) return null;
  return formatValorDoNegocio(cents, currency ?? MOEDA_PADRAO, { semCentavos: true });
}

export function KanbanCard({
  card,
  lead,
  index,
  pipelineId,
  isSelected,
  isSelecting = false,
  pulseCount = 0,
  onSelect,
  onOpen,
  etapas: stages,
  onMoverPara: onMoveTo,
  denso: dense = false,
  somenteLeitura: onlyRead = false,
}: KanbanCardProps) {
  const t = useT();
  const value = formatValue(card.valueCents, card.currency);
  const recurring = rotuloDaRecorrencia(
    card.recurringValueCents,
    card.recurringPeriod,
    card.currency ?? MOEDA_PADRAO,
    { semCentavos: true, sufixo: t("/month") },
  );
  const state = resolveCardState(card, t);
  const age = stageAgeLabel(card.hoursInStage, t);

  const decideClick = (e: {
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
  }): void => {
    if (e.shiftKey) {
      onSelect?.(card.id, "intervalo");
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      onSelect?.(card.id, "alterna");
      return;
    }
    onOpen?.(card.id);
  };
  const handleClick = (e: MouseEvent<HTMLDivElement>) => decideClick(e);

  return (
    <Draggable draggableId={card.id} index={index} isDragDisabled={onlyRead}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.draggableProps}
          {...provided.dragHandleProps}
          role="group"
          aria-label={`${t("Deal")}: ${card.title}`}
          onClick={handleClick}
          title={card.tags.length > 0 ? `Tags: ${card.tags.join(", ")}` : undefined}
          data-densidade={dense ? "compacta" : "confortavel"}
          className={cn(
            "group relative overflow-hidden rounded-md border border-border bg-surface",
            dense ? "py-1.5 pl-2.5 pr-2" : "py-2.5 pl-3 pr-3",
            "shadow-xs transition-colors",
            "hover:border-border-strong",
            snapshot.isDragging && "rotate-1 shadow-md ring-1 ring-accent/40",
            isSelected && "ring-2 ring-accent",
          )}
        >
          {pulseCount > 0 && (
            <span
              key={pulseCount}
              aria-hidden
              data-pulse={pulseCount}
              className="card-pulse pointer-events-none absolute inset-0"
            />
          )}
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-0 left-0 w-0.5",
              state.border === "accent" && "bg-accent",
              state.border === "warning" && "bg-warning",
              state.border === "neutral" && "bg-transparent",
            )}
          />

          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-start gap-1.5">
              {!onlyRead && (
                <input
                  type="checkbox"
                  checked={Boolean(isSelected)}
                  aria-label={`${t("Select")}: ${card.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect?.(card.id, e.shiftKey ? "intervalo" : "alterna");
                  }}
                  onChange={() => {
                  }}
                  className={cn(
                    "mt-1 h-4 w-4 shrink-0 cursor-pointer accent-accent transition-opacity",
                    "focus:opacity-100 focus-visible:outline-2 focus-visible:outline-accent",
                    isSelected || isSelecting
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100",
                  )}
                />
              )}
              {card.canonicalTag && (
                <span
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                  title={card.canonicalTag}
                  role="img"
                  aria-label={`${t("Tag")}: ${card.canonicalTag}`}
                />
              )}
              <h3
                title={dense ? card.title : undefined}
                className={cn(
                  "text-sm font-medium leading-5 text-text",
                  dense ? "line-clamp-1 h-5" : "line-clamp-2 h-10",
                )}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    decideClick(e);
                  }}
                  className="text-left hover:underline"
                >
                  {card.title}
                </button>
              </h3>
            </div>
            {!onlyRead && (
              <KanbanCardActions
                lead={lead}
                pipelineId={pipelineId}
                etapas={stages}
                onMoverPara={onMoveTo}
              />
            )}
          </div>

          {/* ② valor — altura reservada mesmo sem valor, senão o card encolhe.
              `card-valor` é o observável do teste: o MESMO elemento carrega o
              valor único e a mensalidade, para nenhuma tela de teste achar que
              "os dois aparecem" olhando dois lugares diferentes. */}
          <p
            data-testid="card-valor"
            className={cn(
              "flex items-baseline gap-1 font-medium tabular-nums",
              dense ? "mt-0.5 h-4 text-[11px] leading-4" : "mt-1 h-5 text-xs leading-5",
              value || recurring ? "text-text" : "text-text-muted",
            )}
            title={recurring ? `${value ?? ""} + ${recurring}`.trim() : undefined}
          >
            {(value || recurring) && (
              <span className="truncate">{value ?? t("No one-time value")}</span>
            )}
            {recurring && (
              <span className="shrink-0 text-text-muted">
                {value ? "+ " : ""}
                {recurring}
              </span>
            )}
            {!value && !recurring && "—"}
          </p>

          <div
            className={cn(
              "flex items-center gap-2 text-xs",
              dense ? "mt-1 h-5" : "mt-1.5 h-6",
            )}
          >
            {state.slot.type === "awaiting" && (
              <NextActionSlot
                label={state.slot.label}
                leadId={card.id}
                approvedSeq={lead.next_action?.seq ?? -1}
                pipelineId={pipelineId}
              />
            )}
            {state.slot.type === "reactivation" && (
              <ReactivationSlot
                leadId={card.id}
                proposalId={state.slot.proposalId}
                expiresAt={state.slot.expiresAt}
                pipelineId={pipelineId}
              />
            )}
            {state.slot.type === "cooling" && (
              <span className="truncate text-warning-fg">{state.slot.label}</span>
            )}
            {state.slot.type === "meter" && (
              <ScoreSlot
                probability={state.slot.probability}
                band={state.slot.band}
                reason={state.slot.reason}
                factors={state.slot.factors}
              />
            )}
          </div>

          {!dense && (
            <>
              <ConversaSlot
                conversa={lead.conversa}
                contactId={lead.contact_id}
                phone={lead.contact_phone}
              />

              <ContatoNoCard lead={lead} />
            </>
          )}

          <ArquivosNoCard lead={lead} />

          <div
            className={cn(
              "flex items-center justify-between gap-2",
              dense ? "mt-1 h-5" : "mt-1 h-6",
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <OwnerBadge
                ownerKind={card.owner.kind}
                ownerName={card.owner.name}
                agentVersion={card.owner.agentVersion}
                foraDaEquipe={card.owner.foraDaEquipe}
              />
              <TarefasNoCard tarefas={lead.tarefas} />
            </div>
            <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-text-muted">
              {state.showStageAge && age
                ? `${age} ${t("in")} ${card.stageName}`
                : `${t("in")} ${card.stageName}`}
            </span>
          </div>
        </div>
      )}
    </Draggable>
  );
}
