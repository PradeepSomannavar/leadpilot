
import { computeInitialRunAt } from "@/lib/agent-engine/cron/schedule";

import type { JanelaDeRetorno } from "./janela";


export type SituacaoDoRetorno = "agendado" | "disparado" | "nao_disparado" | "cancelado";


export interface PayloadDoRetorno {
  /** Por que voltar a falar — vai ao turno futuro e à timeline. Sem PII nova. */
  reason: string;

  promise: string | null;

  promised_at: string | null;

  context_snapshot?: string | null;

  source?: string;
}

export interface RetornoAgendado {
  id: string;
  contactId: string;

  quando: string;

  prometidoPara: string | null;
  situacao: SituacaoDoRetorno;
  motivo: string;
  promessa: string | null;
  canceladoEm: string | null;
  motivoDoCancelamento: string | null;
}


export interface RetornoDb {

  buscaRetornoVivo(orgId: string, contactId: string): Promise<RetornoAgendado | null>;

  insere(
    orgId: string,
    input: { contactId: string; quando: Date; payload: PayloadDoRetorno },
  ): Promise<RetornoAgendado>;
  buscaPorId(orgId: string, returnId: string): Promise<RetornoAgendado | null>;

  marcaCancelado(
    orgId: string,
    returnIdLocal: string,
    when: Date,
    reasonLocal: string,
  ): Promise<boolean>;

  lista(orgId: string, contactId: string, limit: number): Promise<RetornoAgendado[]>;
}

// A regra, pura

export type RecusaDeAgendamento =
  | "instante_invalido"
  | "instante_no_passado"
  | "instante_fora_da_janela"
  | "ja_existe_retorno";

export interface InstanteAceito {
  ok: true;
  quando: Date;
}
export interface InstanteRecusado {
  ok: false;
  codigo: Exclude<RecusaDeAgendamento, "ja_existe_retorno">;
}

/** Duração em português — só ordem de grandeza, nunca PII. */
export function duracaoLegivel(ms: number): string {
  const minutos = Math.round(ms / 60_000);
  if (minutos < 60) return `${minutos} min`;
  const hours = Math.round(ms / 3_600_000);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(ms / 86_400_000)} dias`;
}


export function validaInstanteDoRetorno(
  promisedIso: string,
  now: Date,
  window: JanelaDeRetorno,
): InstanteAceito | InstanteRecusado {
  const ms = Date.parse(promisedIso);
  if (Number.isNaN(ms)) return { ok: false, codigo: "instante_invalido" };

  const nowMs = now.getTime();
  if (ms <= nowMs) return { ok: false, codigo: "instante_no_passado" };
  if (ms < nowMs + window.minAheadMs || ms > nowMs + window.maxAheadMs) {
    return { ok: false, codigo: "instante_fora_da_janela" };
  }
  return { ok: true, quando: new Date(ms) };
}



export interface AgendaRetornoInput {

  motivo: string;
  /** Instante ABSOLUTO, ISO 8601. Relativo ("amanhã") é lido dias depois e não significa nada. */
  prometidoPara: string;

  promessa: string;
  contexto?: string | null;
  source?: string;
}

export type ResultadoDoAgendamento =
  | { ok: true; retorno: RetornoAgendado }
  | {
      ok: false;
      codigo: RecusaDeAgendamento;

      existente?: RetornoAgendado;

      janela: JanelaDeRetorno;
    };


export async function agendaRetorno(
  db: RetornoDb,
  cfg: { agora: Date; janela: JanelaDeRetorno },
  ids: { orgId: string; contactId: string },
  input: AgendaRetornoInput,
): Promise<ResultadoDoAgendamento> {
  const instant = validaInstanteDoRetorno(input.prometidoPara, cfg.agora, cfg.janela);
  if (!instant.ok) return { ok: false, codigo: instant.codigo, janela: cfg.janela };

  const live = await db.buscaRetornoVivo(ids.orgId, ids.contactId);
  if (live) {
    return { ok: false, codigo: "ja_existe_retorno", existente: live, janela: cfg.janela };
  }



  const whenLocal = computeInitialRunAt(
    { kind: "at", at: instant.quando },
    cfg.agora.getTime(),
    cfg.janela.staggerWindowMs,
    ids.contactId,
  );

  const retorno = await db.insere(ids.orgId, {
    contactId: ids.contactId,
    quando: whenLocal,
    payload: {
      reason: input.motivo,
      promise: input.promessa,
      promised_at: input.prometidoPara,
      context_snapshot: input.contexto ?? null,
      ...(input.source ? { source: input.source } : {}),
    },
  });

  return { ok: true, retorno };
}

export type RecusaDeCancelamento = "nao_encontrado" | "ja_encerrado";

export type ResultadoDoCancelamento =
  | { ok: true; retorno: RetornoAgendado }
  | { ok: false; codigo: RecusaDeCancelamento; existente?: RetornoAgendado };


export async function cancelaRetorno(
  db: RetornoDb,
  cfg: { agora: Date },
  ids: { orgId: string; retornoId: string },
  input: { motivo: string },
): Promise<ResultadoDoCancelamento> {
  const current = await db.buscaPorId(ids.orgId, ids.retornoId);
  if (!current) return { ok: false, codigo: "nao_encontrado" };
  if (current.situacao !== "agendado") {
    return { ok: false, codigo: "ja_encerrado", existente: current };
  }



  const booked = await db.marcaCancelado(ids.orgId, ids.retornoId, cfg.agora, input.motivo);
  if (!booked) {
    const reread = await db.buscaPorId(ids.orgId, ids.retornoId);
    return { ok: false, codigo: "ja_encerrado", ...(reread ? { existente: reread } : {}) };
  }

  return {
    ok: true,
    retorno: {
      ...current,
      situacao: "cancelado",
      canceladoEm: cfg.agora.toISOString(),
      motivoDoCancelamento: input.motivo,
    },
  };
}


export const LIMITE_PADRAO_DA_LISTA = 20;

export async function listaRetornos(
  db: RetornoDb,
  ids: { orgId: string; contactId: string },
  opts: { limite?: number } = {},
): Promise<RetornoAgendado[]> {
  const limitLocal = Math.min(Math.max(opts.limite ?? LIMITE_PADRAO_DA_LISTA, 1), 100);
  return db.lista(ids.orgId, ids.contactId, limitLocal);
}


export function situacaoDoRetorno(row: {
  enabled: boolean;
  cancelled_at: string | null;
  last_error?: string | null;
}): SituacaoDoRetorno {
  if (row.cancelled_at !== null) return "cancelado";
  if (row.enabled) return "agendado";
  return row.last_error === "org_nao_operante" ? "nao_disparado" : "disparado";
}


export function statusDaPromessaNaFila(row: {
  enabled: boolean;
  cancelled_at: string | null;
  last_error: string | null;
}): "agendada" | "concluída" | "cancelada" | "não disparada" {
  const situation = situacaoDoRetorno(row);
  if (situation === "cancelado") return "cancelada";
  if (situation === "agendado") return "agendada";
  return situation === "nao_disparado" ? "não disparada" : "concluída";
}
