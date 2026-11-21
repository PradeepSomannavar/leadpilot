/** Plano de tempo de um follow-up — PURO, sem acesso a banco. */
import { z } from "zod";

import type { FlowNode } from "./graph-schema";

/** Uma espera adaptativa já decidida: o que a IA pediu, o que o nó permitiu, e por quê. */
export const esperaPlanejadaSchema = z.object({
  escolhido_ms: z.number().int().nonnegative(),
  min_ms: z.number().int().nonnegative(),
  max_ms: z.number().int().nonnegative(),
  /** O que o modelo propôs ANTES do clamp — o dossiê precisa poder mostrar a diferença. */
  proposto_ms: z.number().int(),
  clampado: z.boolean(),
  /** Frase curta em pt-br: é o que a tela mostra ao operador. Sem isto a feature vira caixa-preta. */
  motivo: z.string(),
});
export type EsperaPlanejada = z.infer<typeof esperaPlanejadaSchema>;

export const timingPlanSchema = z.object({
  decidido_em: z.string(),
  modelo: z.string(),
  esperas: z.record(z.string(), esperaPlanejadaSchema),
});
export type TimingPlan = z.infer<typeof timingPlanSchema>;

/** O que o planejador precisa saber sobre cada espera adaptativa do grafo pinado. */
export interface EsperaAdaptativa {
  node_id: string;
  label: string;
  min_ms: number;
  max_ms: number;
  guidance?: string;
}

/** Proposta crua do modelo para uma espera — antes do clamp. */
export interface PropostaDeEspera {
  node_id: string;
  aguardar_ms: number;
  motivo: string;
}

/**
 * As esperas adaptativas do grafo, na ordem em que aparecem. Vazio ⇒ o fluxo
 * não tem nada a planejar e o acionamento NÃO paga uma chamada de modelo.
 */
export function coletarEsperasAdaptativas(nodes: FlowNode[]): EsperaAdaptativa[] {
  const esperas: EsperaAdaptativa[] = [];
  for (const node of nodes) {
    if (node.type !== "wait" || node.config.mode !== "smart") continue;
    esperas.push({
      node_id: node.id,
      label: node.label,
      min_ms: node.config.min_ms,
      max_ms: node.config.max_ms,
      ...(node.config.guidance !== undefined ? { guidance: node.config.guidance } : {}),
    });
  }
  return esperas;
}

/**
 * Grampeia a proposta no intervalo do nó. Proposta não-finita (o modelo
 * devolveu lixo que passou pelo parse) degrada para o MÍNIMO — o lado seguro …
 */
export function clampEspera(
  propostoMs: number,
  minMs: number,
  maxMs: number,
): { escolhido_ms: number; clampado: boolean } {
  const base = Number.isFinite(propostoMs) ? Math.trunc(propostoMs) : minMs;
  const escolhido = Math.min(Math.max(base, minMs), maxMs);
  return { escolhido_ms: escolhido, clampado: escolhido !== base };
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
  const porNo = new Map(input.propostas.map((p) => [p.node_id, p]));
  const esperas: Record<string, EsperaPlanejada> = {};

  for (const espera of input.esperas) {
    const proposta = porNo.get(espera.node_id);
    if (proposta === undefined) continue;
    const { escolhido_ms, clampado } = clampEspera(proposta.aguardar_ms, espera.min_ms, espera.max_ms);
    esperas[espera.node_id] = {
      escolhido_ms,
      min_ms: espera.min_ms,
      max_ms: espera.max_ms,
      proposto_ms: Number.isFinite(proposta.aguardar_ms) ? Math.trunc(proposta.aguardar_ms) : espera.min_ms,
      clampado,
      motivo: proposta.motivo,
    };
  }

  return { decidido_em: input.agora.toISOString(), modelo: input.modelo, esperas };
}

/**
 * A espera planejada deste nó, ou `null` se não houver plano legível para ele.
 * `null` é o caminho de compatibilidade:
 */
export function esperaPlanejadaDe(timingPlan: unknown, nodeId: string): EsperaPlanejada | null {
  if (timingPlan === null || timingPlan === undefined) return null;
  const parsed = timingPlanSchema.safeParse(timingPlan);
  if (!parsed.success) return null;
  return parsed.data.esperas[nodeId] ?? null;
}
