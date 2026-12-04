"use client";
import { useCallback, useMemo, useState } from "react";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { useQueryClient } from "@tanstack/react-query";
import { useT } from "@/hooks/i18n/useT";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { chaveDoQuadro, useBoard } from "@/hooks/kanban/useBoard";
import { useMoveCard, type MoveArgs, type RecusaDeCampos, type RetomadaPendente } from "@/hooks/kanban/useMoveCard";
import { useRenameStage } from "@/hooks/kanban/useRenameStage";
import { CamposObrigatoriosDialog } from "./CamposObrigatoriosDialog";
import { LoseLeadDialog } from "./LoseLeadDialog";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useAtRiskLeads } from "@/hooks/leads/useAtRiskLeads";
import { useReactivations } from "@/hooks/leads/useReactivations";
import { midpoint } from "@/lib/kanban/fractional-indexing";
import { ordenarEtapasDoFunil } from "@/lib/kanban/ordem-das-etapas";
import { posicaoNoFimDaEtapa, proximoNaEtapaInteira } from "@/lib/kanban/vizinho-na-etapa";
import { compararNaEtapa, posicaoNoTopoDaEtapa } from "@/lib/kanban/entrada-na-etapa";
import { decideMotivoDaPerda } from "@/lib/leads/motivo-da-perda";
import type { Lead } from "@/lib/types/leads";
import type { BoardData, Pipeline, Stage } from "@/lib/kanban/types";
import { StageColumn } from "./StageColumn";
import { LeadDossier } from "./LeadDossier";
import { RetomarComoNovoNegocioDialog } from "./RetomarComoNovoNegocioDialog";
import { atalhosDoFunil } from "@/lib/leads/atalhos-do-card";
import { camposPorEscopo, camposDoFunil } from "@/lib/leads/campos-do-funil";

interface KanbanBoardProps {
  pipelineId: string;
  /** Optional override: if provided, skips internal useBoard fetch. */
  stages?: Stage[];
  leads?: Lead[];
  pipeline?: Pipeline;
  selectedIds?: string[];
  pulses?: Map<string, number>;
  onSelectionChange?: (ids: string[]) => void;
  leadInicial?: string | null;
  hrefDoNegocio?: (leadId: string) => string;
  podeRenomearEtapa?: boolean;
  denso?: boolean;
  somenteLeitura?: boolean;
}

function groupLeadsByStage(stages: Stage[], leads: Lead[]): Map<string, Lead[]> {
  const map = new Map<string, Lead[]>();
  for (const stage of stages) map.set(stage.id, []);
  for (const lead of leads) {
    const bucket = map.get(lead.stage_id);
    if (bucket) bucket.push(lead);
  }
  for (const list of map.values()) {
    list.sort(compararNaEtapa);
  }
  return map;
}

function BoardSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
      {[0, 1, 2].map((c) => (
        <div
          key={c}
          className="flex w-80 shrink-0 flex-col gap-2 rounded-lg border border-border bg-surface-elevated/40 p-3"
        >
          <Skeleton className="h-5 w-32" />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

export function KanbanBoard({
  pipelineId,
  stages: stagesProp,
  leads: leadsProp,
  pipeline: pipelineProp,
  selectedIds,
  pulses: pulsesProp,
  onSelectionChange,
  leadInicial: leadInitial,
  hrefDoNegocio: hrefOfDeal,
  podeRenomearEtapa: canRenameStage = false,
  denso: dense = false,
  somenteLeitura: onlyRead = false,
}: KanbanBoardProps) {
  const t = useT();
  const useExternal = stagesProp !== undefined && leadsProp !== undefined;
  const queryResult = useBoard(useExternal ? null : pipelineId);
  const qc = useQueryClient();
  const renameStage = useRenameStage(pipelineId);
  const [rejectionOfFields, setRejectionOfFields] = useState<RecusaDeCampos | null>(null);
  const [resumption, setResumption] = useState<RetomadaPendente | null>(null);
  const [lossPending, setLossPending] = useState<MoveArgs | null>(null);
  const moveCard = useMoveCard(pipelineId, {
    onCamposFaltando: setRejectionOfFields,
    onRetomada: setResumption,
  });
  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );
  const { data: atRisk } = useAtRiskLeads();
  const { data: proposalsLiveItems } = useReactivations();
  const reactivations = useMemo(() => {
    const m = new Map<string, { proposalId: string; expiresAt: string }>();
    for (const p of proposalsLiveItems ?? []) {
      m.set(p.lead_id, { proposalId: p.proposal_id, expiresAt: p.expires_at });
    }
    return m;
  }, [proposalsLiveItems]);
  const coolingIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of atRisk?.items ?? []) {
      if (item.pipeline_id !== pipelineId) continue;
      if (item.risk === "em_risco" || item.risk === "critico") ids.add(item.id);
    }
    return ids;
  }, [atRisk, pipelineId]);
  const canonicalTags = useMemo(() => {
    const raw = (pipelineProp ?? queryResult.data?.pipeline)?.settings?.canonical_tags;
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
  }, [pipelineProp, queryResult.data?.pipeline]);

  const [dossierId, setDossierId] = useState<string | null>(leadInitial ?? null);
  const [internalSelected, setInternalSelected] = useState<Set<string>>(new Set());
  const selectedLeadIds = useMemo(
    () => (selectedIds ? new Set(selectedIds) : internalSelected),
    [selectedIds, internalSelected],
  );

  const data = useExternal
    ? {
        pipeline: pipelineProp ?? ({} as Pipeline),
        stages: stagesProp,
        leads: leadsProp,
      }
    : queryResult.data;

  const stagesOfBoard = useMemo(
    () => ordenarEtapasDoFunil(data?.stages ?? []).filter((e) => !e.is_archived),
    [data?.stages],
  );
  const isLoading = useExternal ? false : queryResult.isLoading;
  const isError = useExternal ? false : queryResult.isError;
  const error = useExternal ? null : queryResult.error;

  const leadOfDossier =
    dossierId && !onlyRead
      ? (data?.leads.find((l) => l.id === dossierId) ?? null)
      : null;

  const grouped = useMemo(() => {
    if (!data) return null;
    return groupLeadsByStage(stagesOfBoard, data.leads);
  }, [data, stagesOfBoard]);

  const handleSelectMany = useCallback(
    (leadIds: string[], mark: boolean) => {
      const apply = (prev: Set<string>): Set<string> => {
        const next = new Set(prev);
        for (const id of leadIds) {
          if (mark) next.add(id);
          else next.delete(id);
        }
        return next;
      };
      if (onSelectionChange) {
        onSelectionChange(Array.from(apply(selectedLeadIds)));
      } else {
        setInternalSelected((prev) => apply(prev));
      }
    },
    [onSelectionChange, selectedLeadIds],
  );

  const moveTo = useCallback(
    (args: MoveArgs) => {
      const stageLocal = data?.stages.find((s) => s.id === args.stageId);
      const lead = data?.leads.find((l) => l.id === args.leadId);
      const reasonCurrent =
        lead && (lead.status === "lost" || lead.stage_id === args.stageId) ? lead.lost_reason : null;
      if (!decideMotivoDaPerda({ etapaDeDestino: stageLocal, motivoAtual: reasonCurrent }).ok) {
        setLossPending(args);
        return;
      }
      moveCard.mutate(args);
    },
    [data, moveCard],
  );

  const onMoveByList = useCallback(
    (lead: Lead, stageId: string) => {
      const pipelineLocal = qc.getQueryData<BoardData>(chaveDoQuadro(pipelineId))?.leads ?? data?.leads ?? [];
      const stageLocal2 = pipelineLocal.filter((l) => l.stage_id === stageId);
      moveTo({
        leadId: lead.id,
        stageId,
        positionInStage:
          stageId === lead.stage_id ? posicaoNoFimDaEtapa(stageLocal2, lead.id) : posicaoNoTopoDaEtapa(stageLocal2, lead.id),
        expectedUpdatedAt: lead.updated_at,
      });
    },
    [qc, pipelineId, data, moveTo],
  );

  const handleDragEnd = useCallback(
    (result: DropResult) => {
      if (onlyRead) return;
      if (!data || !grouped) return;
      const { source, destination, draggableId } = result;
      if (!destination) return;
      if (
        source.droppableId === destination.droppableId &&
        source.index === destination.index
      ) {
        return;
      }

      const lead = data.leads.find((l) => l.id === draggableId);
      if (!lead) return;

      const destStageId = destination.droppableId;
      const destList = (grouped.get(destStageId) ?? []).filter(
        (l) => l.id !== draggableId,
      );

      const before = destination.index > 0 ? destList[destination.index - 1] : null;
      const stageWhole =
        qc
          .getQueryData<BoardData>(chaveDoQuadro(pipelineId))
          ?.leads.filter((l) => l.stage_id === destStageId) ?? null;
      const after = proximoNaEtapaInteira(
        before ?? null,
        destList[destination.index] ?? null,
        stageWhole,
        draggableId,
      );

      const newPosition = midpoint(
        before?.position_in_stage ?? null,
        after?.position_in_stage ?? null,
      );

      if (Number.isNaN(newPosition)) {
        // Collision — Wave 8 will handle global rebalance. For now, abort silently.
        return;
      }

      moveTo({
        leadId: lead.id,
        stageId: destStageId,
        positionInStage: newPosition,
        expectedUpdatedAt: lead.updated_at,
      });
    },
    [data, grouped, moveTo, qc, pipelineId, onlyRead],
  );

  if (isLoading) {
    return <BoardSkeleton />;
  }

  if (isError) {
    return (
      <Card className="m-4 p-6 text-sm text-text-muted">
        {t("Failed to load the board.")}
        {error instanceof Error ? ` ${error.message}` : null}
      </Card>
    );
  }

  if (!data || !grouped) {
    return null;
  }

  if (stagesOfBoard.length === 0) {
    return (
      <Card className="m-4 p-6 text-sm text-text-muted">
        {t("No deals in this pipeline yet.")}
      </Card>
    );
  }

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <div
        className="flex min-h-0 flex-1 items-start gap-3 overflow-auto px-4 pb-4"
        data-quadro-do-funil
      >
        <div
          className="flex min-h-full w-max items-stretch gap-3"
          data-faixa-das-etapas
        >
          {stagesOfBoard.map((stage) => (
            <StageColumn
              key={stage.id}
              stage={stage}
              leads={grouped.get(stage.id) ?? []}
              pipelineId={pipelineId}
              ownerNames={ownerNames}
              coolingIds={coolingIds}
              reactivations={reactivations}
              pulses={pulsesProp ?? queryResult.pulses}
              canonicalTags={canonicalTags}
              selectedLeadIds={selectedLeadIds}
              onSelectMany={handleSelectMany}
              onOpen={setDossierId}
              etapas={stagesOfBoard}
              onMoverPara={onMoveByList}
              podeRenomear={canRenameStage}
              onRenomear={(nameLocal) => renameStage.mutate({ stageId: stage.id, name: nameLocal })}
              denso={dense}
              somenteLeitura={onlyRead}
            />
          ))}
        </div>
      </div>
      {leadOfDossier && (
        <LeadDossier
          open
          onOpenChange={(v: boolean) => !v && setDossierId(null)}
          lead={leadOfDossier}
          pipelineId={pipelineId}
          expandirHref={hrefOfDeal?.(leadOfDossier.id)}
          fieldDefs={camposPorEscopo(camposDoFunil(data.pipeline.settings ?? null), "negocio")}
          stageName={
            stagesOfBoard.find((s) => s.id === leadOfDossier.stage_id)?.name ?? "—"
          }
          ownerNames={ownerNames}
          etapas={stagesOfBoard}
          onMudarEtapa={(stageId) => onMoveByList(leadOfDossier, stageId)}
          atalhos={atalhosDoFunil(data.pipeline.settings ?? null)}
        />
      )}

      <CamposObrigatoriosDialog
        open={rejectionOfFields !== null}
        onOpenChange={(openLocal) => {
          if (!openLocal) setRejectionOfFields(null);
        }}
        recusa={rejectionOfFields}
        isPending={moveCard.isPending}
        onConfirmar={({ customFields, wonReason }) => {
          if (!rejectionOfFields) return;
          const { args } = rejectionOfFields;
          setRejectionOfFields(null);
          moveCard.mutate({
            ...args,
            customFields,
            ...(wonReason !== undefined ? { wonReason } : {}),
          });
        }}
      />
      <LoseLeadDialog
        key={lossPending?.leadId ?? "fechado"}
        open={lossPending !== null}
        onOpenChange={(openLocal2) => {
          if (!openLocal2) setLossPending(null);
        }}
        pipelineId={pipelineId}
        submitting={moveCard.isPending}
        onConfirm={(lostReason) => {
          if (!lossPending) return;
          setLossPending(null);
          moveCard.mutate({ ...lossPending, lostReason });
        }}
      />
      {resumption && (
        <RetomarComoNovoNegocioDialog
          open
          onOpenChange={(v: boolean) => !v && setResumption(null)}
          leadId={resumption.leadId}
          stageId={resumption.stageId}
          pipelineId={pipelineId}
        />
      )}
    </DragDropContext>
  );
}
