"use client";

import type { NodeProps } from "@xyflow/react";

import type { FlowNode } from "@/lib/followup/graph-schema";
import type { RFNode } from "@/lib/followup/graph-mappers";
import { useT } from "@/hooks/i18n/useT";
import { rotuloDoMotivoDePerda } from "@/lib/schemas/leads";
import { useEtapasDoFluxo } from "../EtapasDoFluxo";
import { NODE_VISUALS, describeNodeConfig } from "./nodeVisuals";
import { NodeCard } from "./NodeCard";

/** The `move_lead` node on the canvas (#2065) — "move lead in pipeline." */
export function MoveLeadNode({ id, data, selected }: NodeProps<RFNode>) {
  const t = useT();
  const { etapas: stages } = useEtapasDoFluxo();
  const config = data.config as Extract<FlowNode, { type: "move_lead" }>["config"];
  const stage = stages.find((e) => e.stageId === config.stage_id);
  const motivo = (config.lost_reason ?? "").trim();
  const base = describeNodeConfig("move_lead", data.config, t);
  const subtitle =
    stage?.isPerda === true
      ? motivo
        ? `${base} · ${t(rotuloDoMotivoDePerda(motivo))}`
        : `${base} · ${t("missing the loss reason")}`
      : base;
  return (
    <NodeCard
      id={id}
      visual={NODE_VISUALS.move_lead}
      label={data.label}
      subtitle={subtitle}
      selected={selected}
      errors={data.errors}
    />
  );
}
