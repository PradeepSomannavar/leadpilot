
import { z } from "zod";

import type { FlowNode } from "./graph-schema";


export const esperaPlanejadaSchema = z.object({
  escolhido_ms: z.number().int().nonnegative(),
  min_ms: z.number().int().nonnegative(),
  max_ms: z.number().int().nonnegative(),

  proposto_ms: z.number().int(),
  clampado: z.boolean(),

  motivo: z.string(),
});
export type EsperaPlanejada = z.infer<typeof esperaPlanejadaSchema>;

export const timingPlanSchema = z.object({
  decidido_em: z.string(),
  modelo: z.string(),
  esperas: z.record(z.string(), esperaPlanejadaSchema),
});
export type TimingPlan = z.infer<typeof timingPlanSchema>;


export interface EsperaAdaptativa {
  node_id: string;
  label: string;
  min_ms: number;
  max_ms: number;
  guidance?: string;
}


export interface PropostaDeEspera {
  node_id: string;
  aguardar_ms: number;
  motivo: string;
}


export function coletarEsperasAdaptativas(nodes: FlowNode[]): EsperaAdaptativa[] {
  const waits: EsperaAdaptativa[] = [];
  for (const node of nodes) {
    if (node.type !== "wait" || node.config.mode !== "smart") continue;
    waits.push({
      node_id: node.id,
      label: node.label,
      min_ms: node.config.min_ms,
      max_ms: node.config.max_ms,
      ...(node.config.guidance !== undefined ? { guidance: node.config.guidance } : {}),
    });
  }
  return waits;
}


export function clampEspera(
  proposedMs: number,
  minMs: number,
  maxMs: number,
): { escolhido_ms: number; clampado: boolean } {
  const base = Number.isFinite(proposedMs) ? Math.trunc(proposedMs) : minMs;
  const selected = Math.min(Math.max(base, minMs), maxMs);
  return { escolhido_ms: selected, clampado: selected !== base };
}

/**
 * Monta o plano a partir das propostas do modelo, clampando cada uma contra o
 * GRAFO PINADO (`esperas`) — nunca contra o que o payload do modelo afirma que …
 */
export function montarTimingPlan(input: {
  esperas: EsperaAdaptativa[];
  propostas: PropostaDeEspera[];
  modelo: string;
  agora: Date;
}): TimingPlan {
  const byIn = new Map(input.propostas.map((p) => [p.node_id, p]));
  const waitsLocal: Record<string, EsperaPlanejada> = {};

  for (const wait of input.esperas) {
    const proposal = byIn.get(wait.node_id);
    if (proposal === undefined) continue;
    const { escolhido_ms: selected_ms, clampado: clamped } = clampEspera(proposal.aguardar_ms, wait.min_ms, wait.max_ms);
    waitsLocal[wait.node_id] = {
      escolhido_ms: selected_ms,
      min_ms: wait.min_ms,
      max_ms: wait.max_ms,
      proposto_ms: Number.isFinite(proposal.aguardar_ms) ? Math.trunc(proposal.aguardar_ms) : wait.min_ms,
      clampado: clamped,
      motivo: proposal.motivo,
    };
  }

  return { decidido_em: input.agora.toISOString(), modelo: input.modelo, esperas: waitsLocal };
}


export function esperaPlanejadaDe(timingPlan: unknown, nodeId: string): EsperaPlanejada | null {
  if (timingPlan === null || timingPlan === undefined) return null;
  const parsed = timingPlanSchema.safeParse(timingPlan);
  if (!parsed.success) return null;
  return parsed.data.esperas[nodeId] ?? null;
}
