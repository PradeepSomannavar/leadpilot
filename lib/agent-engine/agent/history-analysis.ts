import { z } from "zod";
import type pg from "pg";

import {
  MAX_MENSAGENS_DA_ANALISE,
  SYSTEM_DA_ANALISE_DO_HISTORICO,
  montarTranscricaoDoHistorico,
  parseResultadoDaAnaliseDoHistorico,
  pedidoDaAnaliseDoHistorico,
  qualificationPreenchida,
  type MensagemDoHistoricoParaAnalise,
  type MotivoParaPularAnalise,
} from "@/lib/channels/historico/analise";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { recalculaScoreDoLead } from "@/lib/leads/score-writer";

import { runModelCall } from "../edge/llm/run-model-call";
import { withFields } from "../obs/logger";
import type { JobRow, Queryable } from "../queue/queue";
import { insertCheckpoint } from "./abertura/checkpoint";
import type { InboundTurnDeps } from "./inbound-turn";
import { applyLeadStateUpdate } from "./lead-state";

export const historyAnalysisPayloadSchema = z.object({
  importacao_id: z.string().uuid(),
  conversation_id: z.string().uuid(),
}).passthrough();


async function reasonForSkip(
  db: Queryable,
  organizationId: string,
  contactId: string,
  importId: string,
): Promise<MotivoParaPularAnalise | null> {
  const { rows } = await db.query<{ motivo: MotivoParaPularAnalise | null }>(
    `select public.fn_historico_analise_motivo_para_pular($1, $2, $3) as motivo`,
    [organizationId, contactId, importId],
  );
  return rows[0]?.motivo ?? null;
}


export function createHistoryAnalysisHandler(deps: InboundTurnDeps) {
  return async function handleHistoryAnalysis(
    job: JobRow,
    pool: pg.Pool,
    _ctx: { workerId: string },
  ): Promise<void> {
    if (job.kind !== "history_analysis" || job.contact_id === null) {
      throw new Error("history_analysis_sem_contato");
    }
    const payload = historyAnalysisPayloadSchema.parse(job.payload);
    const log = withFields(deps.log, {
      job_id: job.id,
      tenant_id: job.organization_id,
      lead_id: job.contact_id,
      importacao_id: payload.importacao_id,
    });



    const { rows: receipts } = await pool.query<{ id: string }>(
      `select id from lead_checkpoints
        where organization_id = $1 and contact_id = $2 and job_id = $3
        limit 1`,
      [job.organization_id, job.contact_id, job.id],
    );
    if (receipts.length > 0) return;



    const contactId = job.contact_id;
    const reasonBefore = await reasonForSkip(pool, job.organization_id, contactId, payload.importacao_id);
    if (reasonBefore !== null) {
      log.info("histórico não analisado — contato fora da análise", { motivo: reasonBefore });
      return;
    }

    const { rows } = await pool.query<MensagemDoHistoricoParaAnalise>(
      `select id, direction, sent_at::text, body
         from messages
        where organization_id = $1
          and contact_id = $2
          and metadata ->> 'importacao_id' = $3
          and type not in ('reaction', 'system')
          and nullif(btrim(coalesce(body, '')), '') is not null
        order by sent_at desc, id desc
        limit $4`,
      [job.organization_id, job.contact_id, payload.importacao_id, MAX_MENSAGENS_DA_ANALISE],
    );
    const tape = montarTranscricaoDoHistorico([...rows].reverse());
    if (tape.texto === "") {
      log.info("histórico sem texto analisável — job concluído sem alterar o CRM");
      return;
    }

    const call = await runModelCall(
      pool,
      deps.llmCfg,
      {
        tenantId: job.organization_id,
        leadId: job.contact_id,
        jobId: job.id,
        purpose: "checkpoint",
        system: SYSTEM_DA_ANALISE_DO_HISTORICO,
        messages: [{ role: "user", content: pedidoDaAnaliseDoHistorico(tape.texto, tape.truncada) }],
        maxOutputTokens: 3_000,
      },
      { registry: deps.registry, log },
    );
    const resultLocal = parseResultadoDaAnaliseDoHistorico(call.result.text, tape.ids);

    const client = await pool.connect();
    try {
      await client.query("begin");


      const reasonInWrite = await reasonForSkip(client, job.organization_id, contactId, payload.importacao_id);
      if (reasonInWrite !== null) {
        await client.query("rollback");
        log.info("análise descartada — o contato mudou durante a chamada de IA", { motivo: reasonInWrite });
        return;
      }
      await insertCheckpoint(client, {
        tenantId: job.organization_id,
        leadId: job.contact_id,
        jobId: job.id,
        content: {
          commitments: resultLocal.commitments,
          objections: resultLocal.objections,
          next_action: resultLocal.next_action,
          rolling_summary: resultLocal.rolling_summary,
        },
      });

      const qualification = qualificationPreenchida(resultLocal.qualification);
      if (Object.keys(qualification).length > 0 || resultLocal.next_action !== null) {
        const update = await applyLeadStateUpdate(
          client,
          { tenantId: job.organization_id, leadId: job.contact_id, jobId: job.id },
          { qualification, next_action: resultLocal.next_action },
        );
        if (!update.ok) throw new Error(`analise_historico_lead_state:${update.error.code}`);
      }

      const { rows: leads } = await client.query<LeadCandidate>(
        `select id, organization_id, pipeline_id, status, last_activity_at, created_at
           from crm_leads
          where organization_id = $1 and contact_id = $2`,
        [job.organization_id, job.contact_id],
      );
      const target = resolveActiveLeadForContact(leads);
      if (target.routed) await recalculaScoreDoLead(client, job.organization_id, target.leadId);
      await client.query("commit");
      log.info("histórico analisado sem saída ao cliente", {
        mensagens: rows.length,
        truncada: tape.truncada,
        score_recalculado: target.routed,
      });
    } catch (err) {
      await client.query("rollback");
      throw err;
    } finally {
      client.release();
    }
  };
}
