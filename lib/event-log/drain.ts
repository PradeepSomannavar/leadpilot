
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  avisoDeEventoMorto,
  IA_QUE_NAO_RESPONDEU,
  MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
  MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
  MENSAGEM_QUE_NAO_ENTROU,
} from "@/lib/event-log/aviso-de-evento-morto";
import { dispatchEvent, getRegisteredHandlers, type EventRow } from "@/lib/event-log/dispatcher";
import { logger } from "@/lib/logger";
import { ehOperante } from "@/lib/organizacao/operante";

const MAX_ATTEMPTS = 5;


const PROCESSING_STALE_MS = 10 * 60 * 1000;

export interface DrainSummary {

  pulados?: string[];

  deixados_ao_worker?: number;
  scanned: number;
  done: number;
  retried: number;
  failed: number;
  dead: number;
}

function backoffAt(attempts: number): string {
  // 1min, 2min, 4min, 8min... (2^n minutos)
  const minutes = Math.pow(2, attempts);
  return new Date(Date.now() + minutes * 60_000).toISOString();
}


export async function avisarEventoMorto(
  admin: SupabaseClient,
  row: Pick<EventRow, "id" | "organization_id" | "event_type" | "attempts">,
  motivo: string,
): Promise<void> {
  try {
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", row.organization_id)
      .eq("kind", "event_dead")
      .eq("status", "open")
      .neq("title", IA_QUE_NAO_RESPONDEU.titulo)
      .neq("title", MENSAGEM_QUE_NAO_ENTROU.titulo)
      .neq("title", MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU.titulo)
      .neq("title", MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO.titulo)
      .limit(1)
      .maybeSingle();
    if (alreadyOpen) return;



    const { title, body } = avisoDeEventoMorto({
      eventType: row.event_type,
      tentativas: row.attempts + 1,
      motivo,
    });
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: row.organization_id,
      kind: "event_dead",
      severity: "critical",
      title,
      body,
    });
    if (error) {
      // `23505` é o outro dreno chegando primeiro: o índice único parcial
      // `agent_inbox_event_dead_aberto_unico` (migration 0491) recusou a segunda …
      if (error.code === "23505") return;
      logger.error("[event-log.drain] aviso de evento morto recusado", {
        event_id: row.id,
        error: error.message,
      });
    }
  } catch (err) {
    logger.error("[event-log.drain] aviso de evento morto falhou", {
      event_id: row.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}


export interface EscopoDoDreno {
  organizationId: string;
  handlers: readonly string[];
}

export async function drainEventLog(
  admin: SupabaseClient,
  opts: {
    limit?: number;
    escopo?: EscopoDoDreno;

    varrerPresos?: boolean;
  } = {},
): Promise<DrainSummary> {
  const limit = opts.limit ?? 50;
  const scanStuck = opts.varrerPresos ?? true;
  const summary: DrainSummary = {
    scanned: 0,
    done: 0,
    retried: 0,
    failed: 0,
    dead: 0,
    pulados: [],
  };

  const scope = opts.escopo;
  const handledTypes = [
    ...new Set(
      getRegisteredHandlers()
        .filter((h) => !scope || scope.handlers.includes(h.key))
        .flatMap((h) => h.events),
    ),
  ];
  if (!handledTypes.length) return summary;

  const nowIso = new Date().toISOString();



  const limitOfStuck = new Date(Date.now() - PROCESSING_STALE_MS).toISOString();
  const { data: stuck } =
    scope || !scanStuck
      ? { data: [] }
      : await admin
          .from("event_log")
          .select("id, organization_id, event_type, attempts")
          .eq("status", "processing")
          .lt("updated_at", limitOfStuck);



  let claimedLocal = 0;
  for (const stuckLocal of stuck ?? []) {
    const attempts = stuckLocal.attempts + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    // `preso.attempts === 0` é a PRIMEIRA volta deste evento — ninguém o
    // reclamou antes. Ele volta pronto para o mesmo tique (ver acima).
    const firstReturn = stuckLocal.attempts === 0;
    const motivo = `attempt didn't come back within ${PROCESSING_STALE_MS / 60_000} min (process killed?)`;
    const { data: touched } = await admin
      .from("event_log")
      .update({
        status: dead ? "dead" : "pending",
        attempts,
        last_error: motivo,
        next_attempt_at: dead || firstReturn ? null : backoffAt(attempts),
        updated_at: nowIso,
      })
      .eq("id", stuckLocal.id)
      .eq("status", "processing")
      .select("id");
    if (!touched?.length) continue;
    claimedLocal += 1;
    if (dead) {
      summary.dead += 1;
      await avisarEventoMorto(admin, stuckLocal, motivo);
    }
  }
  if (claimedLocal) {
    logger.warn("[event-log.drain] eventos presos em processing devolvidos à fila", {
      quantidade: claimedLocal,
    });
  }

  let pending = admin
    .from("event_log")
    // ─── A VARREDURA NÃO LEVA O CORPO DO EVENTO ────────────────────────────────
    //
    // `payload` e `metadata` são as colunas gordas desta tabela (JSONB com o
    // dossiê inteiro do que disparou o evento) e o dreno carrega 50 linhas por
    // tique para, na maioria delas, só decidir se a linha ainda interessa. Quem
    // chega ao handler — e é quem precisa do corpo — é UMA linha por vez, e o
    // claim abaixo (`update ... select`) já devolve a representação da linha
    // reclamada: o corpo vem de lá, no mesmo round-trip que já existia, sem uma
    // consulta a mais (#3878, item 3).
    //
    // `created_at` também vai no claim: quem monta o `EventRow` do handler
    // continua recebendo a idade do evento (`dispatcher.ts`, "quando o evento
    // foi emitido"), só que lida uma vez por linha processada em vez de 50.
    .select("id, organization_id, event_type, entity_kind, entity_id, consumed_by, attempts")
    .eq("status", "pending")
    .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
    .in("event_type", handledTypes);
  if (scope) pending = pending.eq("organization_id", scope.organizationId);


  const { data: rows, error } = await pending
    .order("created_at", { ascending: !scope })
    .limit(limit);

  if (error) {
    logger.error("[event-log.drain] select failed", { error: error.message });

    return summary;
  }



  const orgIds = [...new Set((rows ?? []).map((r) => (r as { organization_id: string }).organization_id))];
  const stopped = new Set<string>();
  if (orgIds.length) {
    const { data: orgs, error: orgErr } = await admin
      .from("organizations")
      .select("id, status")
      .in("id", orgIds);
    if (orgErr) {
      logger.error("[event-log.drain] status das organizações indisponível — lote adiado", {
        error: orgErr.message,
      });
      return summary;
    }
    const operating = new Set(
      ((orgs ?? []) as Array<{ id: string; status: string | null }>)
        .filter((o) => ehOperante(o.status))
        .map((o) => o.id),
    );
    for (const id of orgIds) if (!operating.has(id)) stopped.add(id);
  }

  for (const raw of rows ?? []) {
    const row = raw as unknown as EventRow;
    summary.scanned += 1;



    if (
      scope &&
      !getRegisteredHandlers().some(
        (h) =>
          scope.handlers.includes(h.key) &&
          h.events.includes(row.event_type) &&
          !row.consumed_by.includes(h.key),
      )
    )
      continue;


    const { data: claimed } = await admin
      .from("event_log")
      .update({ status: "processing", updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "pending")
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
      .select("id, consumed_by, attempts, payload, metadata, created_at");
    const claimedLocal2 = claimed?.[0] as Partial<
      Pick<EventRow, "consumed_by" | "attempts" | "payload" | "metadata" | "created_at">
    > | undefined;
    if (!claimedLocal2) continue;
    // ponytail: as colunas são NOT NULL e o `select` as pede, então no banco
    // sempre voltam; o `??` só cobre dublês de teste que devolvem `{ id }`.
    row.consumed_by = claimedLocal2.consumed_by ?? row.consumed_by;
    row.attempts = claimedLocal2.attempts ?? row.attempts;
    row.payload = (claimedLocal2.payload ?? row.payload) as Record<string, unknown>;
    row.metadata = (claimedLocal2.metadata ?? row.metadata) as Record<string, unknown>;
    if (claimedLocal2.created_at) row.created_at = claimedLocal2.created_at;

    const results = await dispatchEvent(row, {
      orgParada: stopped.has(row.organization_id),
      soHandlers: scope?.handlers,
    });

    const okKeys = results
      .filter((r) => r.status === "ok" || r.status === "skipped")
      .map((r) => r.consumer_key);
    const consumedBy = [...new Set([...row.consumed_by, ...okKeys])];

    if (scope) {
      const failures = results.filter((r) => r.status === "retry" || r.status === "error");
      if (failures.length) {
        logger.warn("[event-log.drain] handler do dreno escopado não concluiu — fica para o worker", {
          event_id: row.id,
          falhas: failures.map((r) => `${r.consumer_key}: ${r.detail ?? r.status}`).join("; "),
        });
      }
      const missingSomeone = getRegisteredHandlers().some(
        (h) => h.events.includes(row.event_type) && !consumedBy.includes(h.key),
      );

      const skipped = results.filter((r) => r.status === "skipped" && r.detail);
      if (skipped.length)
        summary.pulados?.push(
          ...skipped.map((r) => `${row.event_type}/${r.consumer_key}: ${r.detail}`),
        );
      await admin
        .from("event_log")
        .update({
          status: missingSomeone ? "pending" : "done",
          consumed_by: consumedBy,
          updated_at: new Date().toISOString(),
          ...(skipped.length
            ? { last_error: skipped.map((r) => `${r.consumer_key}: ${r.detail}`).join("; ") }
            : {}),
        })
        .eq("id", row.id);
      if (!missingSomeone) summary.done += 1;
      else if (failures.length) summary.retried += 1;
      else summary.deixados_ao_worker = (summary.deixados_ao_worker ?? 0) + 1;
      continue;
    }
    const retry = results.find((r) => r.status === "retry");
    const errors = results.filter((r) => r.status === "error");

    if (retry) {
      // Reagendamento benigno (ex. janela anti-ban): NÃO conta attempt — mesmo
      // que outro handler do mesmo tick tenha retornado erro (esse handler …
      const retryAt = retry.retry_at ?? backoffAt(row.attempts + 1);
      await admin
        .from("event_log")
        .update({
          status: "pending",
          consumed_by: consumedBy,
          next_attempt_at: retryAt,
          updated_at: new Date().toISOString(),
          ...(errors.length
            ? {
                last_error: errors
                  .map((e) => `${e.consumer_key}: ${e.detail ?? "error"}`)
                  .join("; "),
              }
            : {}),
        })
        .eq("id", row.id);
      summary.retried += 1;
    } else if (errors.length) {
      const attempts = row.attempts + 1;
      const dead = attempts >= MAX_ATTEMPTS;
      const motivo = errors.map((e) => `${e.consumer_key}: ${e.detail ?? "error"}`).join("; ");
      await admin
        .from("event_log")
        .update({
          status: dead ? "dead" : "pending",
          attempts,
          consumed_by: consumedBy,
          last_error: motivo,
          next_attempt_at: dead ? null : backoffAt(attempts),
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
      if (dead) await avisarEventoMorto(admin, row, motivo);
      summary[dead ? "dead" : "failed"] += 1;
    } else {

      const skippedLocal = results.filter((r) => r.status === "skipped" && r.detail);

      if (skippedLocal.length)
        summary.pulados?.push(
          ...skippedLocal.map((r) => `${row.event_type}/${r.consumer_key}: ${r.detail}`),
        );
      await admin
        .from("event_log")
        .update({
          status: "done",
          consumed_by: consumedBy,
          updated_at: new Date().toISOString(),
          ...(skippedLocal.length
            ? { last_error: skippedLocal.map((r) => `${r.consumer_key}: ${r.detail}`).join("; ") }
            : {}),
        })
        .eq("id", row.id);
      summary.done += 1;
    }
  }
  return summary;
}
