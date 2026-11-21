/** Cron driver genérico do event_log — a peça prometida em dispatcher.ts. */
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

/** Depois disto, um evento em `processing` é considerado órfão e volta à fila. */
const PROCESSING_STALE_MS = 10 * 60 * 1000;

export interface DrainSummary {
  /** Os `skipped` COM motivo, para o resumo poder ser lido de fora do banco. */
  pulados?: string[];
  /**
   * Dreno escopado: eventos em que o handler do escopo concluiu e que voltaram
   * a `pending` só porque os outros consumidores são do worker.
   */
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

/** O EVENTO QUE MORREU PRECISA DIZER A ALGUÉM QUE MORREU. */
export async function avisarEventoMorto(
  admin: SupabaseClient,
  row: Pick<EventRow, "id" | "organization_id" | "event_type" | "attempts">,
  motivo: string,
): Promise<void> {
  try {
    const { data: jaAberto } = await admin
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
    if (jaAberto) return;

    // `critical` e não `warn`: é a mesma classe de `job_dead` — algo que o
    // produto prometeu fazer parou de tentar.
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

/**
 * Dreno de UMA organização, rodando só alguns handlers — o do webhook de
 * mensagem quando há worker drenando (`lib/dev/kick-local-pipeline.ts`).
 */
export interface EscopoDoDreno {
  organizationId: string;
  handlers: readonly string[];
}

export async function drainEventLog(
  admin: SupabaseClient,
  opts: {
    limit?: number;
    escopo?: EscopoDoDreno;
    /** Se `false`, este tick NÃO procura evento preso em `processing`. */
    varrerPresos?: boolean;
  } = {},
): Promise<DrainSummary> {
  const limit = opts.limit ?? 50;
  const varrerPresos = opts.varrerPresos ?? true;
  const summary: DrainSummary = {
    scanned: 0,
    done: 0,
    retried: 0,
    failed: 0,
    dead: 0,
    pulados: [],
  };

  const escopo = opts.escopo;
  const handledTypes = [
    ...new Set(
      getRegisteredHandlers()
        .filter((h) => !escopo || escopo.handlers.includes(h.key))
        .flatMap((h) => h.events),
    ),
  ];
  if (!handledTypes.length) return summary;

  const nowIso = new Date().toISOString();

  // A linha é marcada `processing` ANTES de o handler rodar, e NADA no produto
  // a devolvia:
  const limiteDePresos = new Date(Date.now() - PROCESSING_STALE_MS).toISOString();
  const { data: presos } =
    escopo || !varrerPresos
      ? { data: [] }
      : await admin
          .from("event_log")
          .select("id, organization_id, event_type, attempts")
          .eq("status", "processing")
          .lt("updated_at", limiteDePresos);

  // Devolver o evento à fila com `attempts` intacto era o laço que derrubava o
  // worker de produção 313 vezes em 2026-09-15:
  let reclamados = 0;
  for (const preso of presos ?? []) {
    const attempts = preso.attempts + 1;
    const dead = attempts >= MAX_ATTEMPTS;
    // `preso.attempts === 0` é a PRIMEIRA volta deste evento — ninguém o
    // reclamou antes. Ele volta pronto para o mesmo tique (ver acima).
    const primeiraVolta = preso.attempts === 0;
    const motivo = `attempt didn't come back within ${PROCESSING_STALE_MS / 60_000} min (process killed?)`;
    const { data: tocado } = await admin
      .from("event_log")
      .update({
        status: dead ? "dead" : "pending",
        attempts,
        last_error: motivo,
        next_attempt_at: dead || primeiraVolta ? null : backoffAt(attempts),
        updated_at: nowIso,
      })
      .eq("id", preso.id)
      .eq("status", "processing")
      .select("id");
    if (!tocado?.length) continue;
    reclamados += 1;
    if (dead) {
      summary.dead += 1;
      await avisarEventoMorto(admin, preso, motivo);
    }
  }
  if (reclamados) {
    logger.warn("[event-log.drain] eventos presos em processing devolvidos à fila", {
      quantidade: reclamados,
    });
  }

  let pendentes = admin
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
  if (escopo) pendentes = pendentes.eq("organization_id", escopo.organizationId);
  // O escopado lê do mais NOVO: a mensagem desta requisição acabou de entrar, e
  // do mais antigo um acúmulo da organização (rajada de respostas a uma …
  const { data: rows, error } = await pendentes
    .order("created_at", { ascending: !escopo })
    .limit(limit);

  if (error) {
    logger.error("[event-log.drain] select failed", { error: error.message });

    return summary;
  }

  // Uma consulta por lote, `in (...)`, ANTES de reclamar qualquer linha. Org
  // que não volta da leitura conta como parada (falha fechada).
  const orgIds = [...new Set((rows ?? []).map((r) => (r as { organization_id: string }).organization_id))];
  const parados = new Set<string>();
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
    const operantes = new Set(
      ((orgs ?? []) as Array<{ id: string; status: string | null }>)
        .filter((o) => ehOperante(o.status))
        .map((o) => o.id),
    );
    for (const id of orgIds) if (!operantes.has(id)) parados.add(id);
  }

  for (const raw of rows ?? []) {
    const row = raw as unknown as EventRow;
    summary.scanned += 1;

    // Linha em que o escopo já fez a sua parte e só espera o worker: reclamá-la
    // tiraria a linha do laço do worker por um instante sem efeito nenhum.
    if (
      escopo &&
      !getRegisteredHandlers().some(
        (h) =>
          escopo.handlers.includes(h.key) &&
          h.events.includes(row.event_type) &&
          !row.consumed_by.includes(h.key),
      )
    )
      continue;

    // Claim otimista — outra instância pode ter pego a mesma linha.
    const { data: claimed } = await admin
      .from("event_log")
      .update({ status: "processing", updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", "pending")
      .or(`next_attempt_at.is.null,next_attempt_at.lte.${nowIso}`)
      .select("id, consumed_by, attempts, payload, metadata, created_at");
    const reclamada = claimed?.[0] as Partial<
      Pick<EventRow, "consumed_by" | "attempts" | "payload" | "metadata" | "created_at">
    > | undefined;
    if (!reclamada) continue;
    // ponytail: as colunas são NOT NULL e o `select` as pede, então no banco
    // sempre voltam; o `??` só cobre dublês de teste que devolvem `{ id }`.
    row.consumed_by = reclamada.consumed_by ?? row.consumed_by;
    row.attempts = reclamada.attempts ?? row.attempts;
    row.payload = (reclamada.payload ?? row.payload) as Record<string, unknown>;
    row.metadata = (reclamada.metadata ?? row.metadata) as Record<string, unknown>;
    if (reclamada.created_at) row.created_at = reclamada.created_at;

    const results = await dispatchEvent(row, {
      orgParada: parados.has(row.organization_id),
      soHandlers: escopo?.handlers,
    });

    const okKeys = results
      .filter((r) => r.status === "ok" || r.status === "skipped")
      .map((r) => r.consumer_key);
    const consumedBy = [...new Set([...row.consumed_by, ...okKeys])];

    if (escopo) {
      const falhas = results.filter((r) => r.status === "retry" || r.status === "error");
      if (falhas.length) {
        logger.warn("[event-log.drain] handler do dreno escopado não concluiu — fica para o worker", {
          event_id: row.id,
          falhas: falhas.map((r) => `${r.consumer_key}: ${r.detail ?? r.status}`).join("; "),
        });
      }
      const faltaAlguem = getRegisteredHandlers().some(
        (h) => h.events.includes(row.event_type) && !consumedBy.includes(h.key),
      );
      // O motivo do `skipped` sobrevive aqui também (ver o ramo `done` abaixo).
      const pulados = results.filter((r) => r.status === "skipped" && r.detail);
      if (pulados.length)
        summary.pulados?.push(
          ...pulados.map((r) => `${row.event_type}/${r.consumer_key}: ${r.detail}`),
        );
      await admin
        .from("event_log")
        .update({
          status: faltaAlguem ? "pending" : "done",
          consumed_by: consumedBy,
          updated_at: new Date().toISOString(),
          ...(pulados.length
            ? { last_error: pulados.map((r) => `${r.consumer_key}: ${r.detail}`).join("; ") }
            : {}),
        })
        .eq("id", row.id);
      if (!faltaAlguem) summary.done += 1;
      else if (falhas.length) summary.retried += 1;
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
      // O MOTIVO DE UM `skipped` SOBREVIVE À LINHA.
      const pulados = results.filter((r) => r.status === "skipped" && r.detail);
      // E o motivo sai também no RESUMO, não só na linha.
      if (pulados.length)
        summary.pulados?.push(
          ...pulados.map((r) => `${row.event_type}/${r.consumer_key}: ${r.detail}`),
        );
      await admin
        .from("event_log")
        .update({
          status: "done",
          consumed_by: consumedBy,
          updated_at: new Date().toISOString(),
          ...(pulados.length
            ? { last_error: pulados.map((r) => `${r.consumer_key}: ${r.detail}`).join("; ") }
            : {}),
        })
        .eq("id", row.id);
      summary.done += 1;
    }
  }
  return summary;
}
