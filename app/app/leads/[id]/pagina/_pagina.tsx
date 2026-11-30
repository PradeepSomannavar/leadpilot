"use client";

/** THE CLIENT-SIDE DEAL PAGE (#4151). */

import { useCallback, useMemo, useState } from "react";

import { LeadDossier } from "@/components/kanban/LeadDossier";
import { CamposObrigatoriosDialog } from "@/components/kanban/CamposObrigatoriosDialog";
import { LoseLeadDialog } from "@/components/kanban/LoseLeadDialog";
import { RetomarComoNovoNegocioDialog } from "@/components/kanban/RetomarComoNovoNegocioDialog";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import {
  useMoveCard,
  type MoveArgs,
  type RecusaDeCampos,
  type RetomadaPendente,
} from "@/hooks/kanban/useMoveCard";
import { apiClient } from "@/lib/api/client";
import { atalhosDoFunil } from "@/lib/leads/atalhos-do-card";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { decideMotivoDaPerda } from "@/lib/leads/motivo-da-perda";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";

/** A fresh read of ONE row — the reference for `updated_at`. */
async function readDeal(leadId: string): Promise<Lead | null> {
  try {
    const res = await apiClient.get<{ data?: Lead } | Lead>(`/api/v1/leads/${leadId}`);
    if (res && typeof res === "object" && "data" in res) {
      return (res as { data?: Lead }).data ?? null;
    }
    return res as Lead;
  } catch {
    // Without a fresh read, use the screen's reference: the server's 409 is a
    // clear response ("reload"), and inventing `updated_at` would be worse.
    return null;
  }
}

export function PaginaDoNegocio({
  lead,
  pipeline: dealPipeline,
  etapas: stages,
  voltarHref: backHref,
}: {
  lead: Lead;
  pipeline: Pipeline;
  etapas: Stage[];
  voltarHref: string;
}) {
  // Deal state starts with the server read and advances with writes
  // from this screen (moving stages).
  const [deal, setDeal] = useState<Lead>(lead);

  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );
  /**
   * Pipeline fields, using the SAME partition as the drawer: the dossier receives
   * prepared `fieldDefs` and never decides on its own which fields belong to the deal.
   */
  const fieldDefs = useMemo(
    () => camposPorEscopo(camposDoFunil(dealPipeline.settings ?? null), "negocio"),
    [dealPipeline.settings],
  );
  const shortcuts = useMemo(() => atalhosDoFunil(dealPipeline.settings ?? null), [dealPipeline.settings]);

  const [rejection, setRejection] = useState<RecusaDeCampos | null>(null);
  const [resumption, setResumption] = useState<RetomadaPendente | null>(null);
  const [loss, setLoss] = useState<MoveArgs | null>(null);

  /**
   * The SAME hook as the board: rejection for required fields opens the dialog that
   * collects and resubmits IN THE SAME write;
   */
  const moveCard = useMoveCard(dealPipeline.id, {
    onCamposFaltando: setRejection,
    onRetomada: setResumption,
  });

  const changeStage = useCallback(
    async (stageId: string) => {
      if (stageId === deal.stage_id) return;
      const stage = stages.find((e) => e.id === stageId);
      if (!stage) return;

      const freshDeal = await readDeal(deal.id);
      const expectedUpdatedAt = freshDeal?.updated_at ?? deal.updated_at;
      const currentReason =
        freshDeal && (freshDeal.status === "lost" || freshDeal.stage_id === stageId)
          ? freshDeal.lost_reason
          : null;

      // The LOST stage requests a reason BEFORE writing, using the same decision as the
      // board (`decideMotivoDaPerda`) — and the window is the SAME dialog.
      if (!decideMotivoDaPerda({ etapaDeDestino: stage, motivoAtual: currentReason }).ok) {
        setLoss({ leadId: deal.id, stageId, expectedUpdatedAt: expectedUpdatedAt });
        return;
      }

      // No `positionInStage`: the page has no column. The server positions it
      // using the entry rule (#3461) — see `moveLeadSchema`.
      moveCard.mutate(
        { leadId: deal.id, stageId, expectedUpdatedAt: expectedUpdatedAt },
        {
          onSuccess: (res) => {
            setDeal((current) => ({ ...current, ...res.data }));
          },
        },
      );
    },
    [stages, moveCard, deal.id, deal.stage_id, deal.updated_at],
  );

  return (
    <>
      <LeadDossier
        variante="pagina"
        voltarHref={backHref}
        lead={deal}
        pipelineId={dealPipeline.id}
        fieldDefs={fieldDefs}
        stageName={stages.find((e) => e.id === deal.stage_id)?.name ?? "—"}
        ownerNames={ownerNames}
        etapas={stages}
        onMudarEtapa={changeStage}
        atalhos={shortcuts}
      />

      <CamposObrigatoriosDialog
        open={rejection !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRejection(null);
        }}
        recusa={rejection}
        isPending={moveCard.isPending}
        onConfirmar={({ customFields, wonReason }) => {
          if (!rejection) return;
          const { args } = rejection;
          setRejection(null);
          moveCard.mutate(
            {
              ...args,
              customFields,
              ...(wonReason !== undefined ? { wonReason } : {}),
            },
            {
              onSuccess: (res) => setDeal((current) => ({ ...current, ...res.data })),
            },
          );
        }}
      />

      {/* One instance per pending action, as on the board: a reason selected and
          canceled for one deal is not preselected for the next. */}
      <LoseLeadDialog
        key={loss?.stageId ?? "fechado"}
        open={loss !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setLoss(null);
        }}
        pipelineId={dealPipeline.id}
        submitting={moveCard.isPending}
        onConfirm={(lostReason) => {
          if (!loss) return;
          const args = loss;
          setLoss(null);
          // `onConfirm` (not `leadId`): there is ONE write — the move with the
          // reason included, as on the board.
          moveCard.mutate(
            { ...args, lostReason },
            {
              onSuccess: (res) => setDeal((current) => ({ ...current, ...res.data })),
            },
          );
        }}
      />

      {resumption && (
        <RetomarComoNovoNegocioDialog
          open
          onOpenChange={(v: boolean) => !v && setResumption(null)}
          leadId={resumption.leadId}
          stageId={resumption.stageId}
          pipelineId={dealPipeline.id}
        />
      )}
    </>
  );
}
