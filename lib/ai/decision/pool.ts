
import type pg from "pg";

import { logger } from "@/lib/logger";

import { JEV_MODEL, type DecisionFailure } from "./cliente";
import { readJevConfig, type JevConfig, type TaskState } from "./config";
import { effectiveTaskState, type JevTask } from "./tarefas";
import { jevErrorCode } from "./textos";

/**
 * O estado da tarefa nesta organização. Leitura que falha vale desligada: sem
 * saber se a empresa consentiu, nada sai para a rede.
 */
export async function taskConfigFromPool(
  pool: pg.Pool,
  organizationId: string,
  task: JevTask,
): Promise<JevConfig> {
  try {
    const { rows } = await pool.query<{ settings: unknown }>(
      "select settings from public.organizations where id = $1",
      [organizationId],
    );
    return readJevConfig(rows[0]?.settings);
  } catch (error) {
    logger.warn("estado do Jev não pôde ser lido; a tarefa segue só com a IA de sempre", {
      organization_id: organizationId,
      tarefa: task.id,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return readJevConfig(null);
  }
}


export async function taskStateFromPool(
  pool: pg.Pool,
  organizationId: string,
  task: JevTask,
): Promise<TaskState> {
  return effectiveTaskState(await taskConfigFromPool(pool, organizationId, task), task);
}


export async function recordActionableFailure(
  pool: pg.Pool,
  input: { organizationId: string; purpose: string; contactId?: string | null; jobId?: string | null },
  failure: DecisionFailure,
): Promise<string | null> {
  if (failure.motivo === "sem_credencial" || failure.motivo === "disjuntor_aberto") return null;
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into public.llm_calls
         (organization_id, contact_id, job_id, purpose, provider, model,
          input_tokens, output_tokens, cost_cents, latency_ms, status, error_code, http_status, origem_da_escolha)
       values ($1, $2, $3, $4, 'typesafe', $5, 0, 0, 0, $6, 'erro', $7, $8, 'jev_observacao')
       returning id`,
      [
        input.organizationId,
        input.contactId ?? null,
        input.jobId ?? null,
        input.purpose,
        `typesafe/${JEV_MODEL}`,
        failure.latenciaMs ?? null,
        jevErrorCode(failure.motivo),
        failure.status,
      ],
    );
    return rows[0]?.id ?? null;
  } catch (error) {
    logger.warn("falha do Jev não foi gravada", {
      organization_id: input.organizationId,
      purpose: input.purpose,
      erro: error instanceof Error ? error.message.slice(0, 200) : typeof error,
    });
    return null;
  }
}
