/**
 * O lado de BANCO da avaliação da parada após envio que decide dinheiro: o gasto
 * que o teto do `executar` soma e os retornos que o lote deixa agendados.
 */
import type pg from "pg";

import { cancelaRetorno } from "@/lib/followup/retorno";
import { criaRetornoDbPg } from "@/lib/followup/retorno-pg";

import { padraoDoLote, type GastoDoLote } from "./avaliacao-parada-apos-envio";

export const NOME_DO_AGENTE = "Avaliação da parada após envio";

/**
 * O gasto do lote em `llm_calls`: as chamadas dos contatos do lote (este e os
 * `executar` anteriores do mesmo lote) e, das sem contato, só as do agente da …
 */
export async function gastoDoLote(pool: pg.Pool, lote: number, desde: Date, sessao: string): Promise<GastoDoLote> {
  const { rows } = await pool.query<{ centavos: number; cegas: number }>(
    `select coalesce(sum(lc.cost_cents), 0)::float8 as centavos,
            (count(*) filter (where coalesce(lc.input_tokens, 0) + coalesce(lc.output_tokens, 0) > 0
                                and coalesce(lc.cost_cents, 0) = 0))::int as cegas
       from llm_calls lc
       left join contacts c on c.id = lc.contact_id
      where (c.id is not null and regexp_replace(c.phone_number, '\\D', '', 'g') ~ $1)
         or (lc.contact_id is null and lc.created_at >= $2
             and lc.agent_id in (select a.id from ai_agents a
                                   join channel_sessions s on s.organization_id = a.organization_id
                                  where s.waha_session_name = $3 and a.name = $4))`,
    [padraoDoLote(lote), desde, sessao, NOME_DO_AGENTE],
  );
  return { centavos: rows[0]?.centavos ?? 0, chamadasCegas: rows[0]?.cegas ?? 0 };
}

export const MOTIVO_DO_CANCELAMENTO = "avaliação da parada: retorno de contato de teste, cancelado pelo roteiro";

/**
 * Cancela os retornos que os turnos do lote agendaram. S2 pede "me chama amanhã
 * às 10h", o modelo agenda de verdade (`cron_jobs` followup_turn), e o worker os …
 */
export async function cancelarRetornosDoLote(pool: pg.Pool, lote: number, agora: Date): Promise<number> {
  const { rows } = await pool.query<{ id: string; organization_id: string }>(
    `select j.id, j.organization_id
       from cron_jobs j
       join contacts c on c.id = j.contact_id and c.organization_id = j.organization_id
      where j.kind = 'at' and j.job_kind = 'followup_turn' and j.enabled
        and regexp_replace(c.phone_number, '\\D', '', 'g') ~ $1`,
    [padraoDoLote(lote)],
  );
  const db = criaRetornoDbPg(pool);
  let cancelados = 0;
  for (const r of rows) {
    const feito = await cancelaRetorno(db, { agora }, { orgId: r.organization_id, retornoId: r.id }, { motivo: MOTIVO_DO_CANCELAMENTO });
    if (feito.ok) cancelados += 1;
  }
  return cancelados;
}
