/** A FALHA DO AGENDADOR VIRA AVISO NA CENTRAL — critério 6 da #2388. */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Logger } from "@/lib/agent-engine/obs/logger";

/**
 * Título estável: é ele que deduplica a abertura entre batidas e identifica o
 * incidente no dia em que a falha deixa de valer (o fechamento filtra por ele).
 */
export const TITULO_DO_AVISO_DO_AGENDADOR =
  "The scheduled connection pause isn't being applied";

export const CORPO_DO_AVISO_DO_AGENDADOR =
  "The maintenance window scheduler couldn't apply a tick: a window may have failed to pause or resume at the set time. The next attempt is automatic; if this warning stays open, check the scheduler log.";

/** O `kind` do aviso em `agent_inbox_items` (vocabulário fechado por CHECK). */
const KIND_DO_AVISO = "other";

export type EstadoDoAgendador =
  /**
   * A batida não foi aplicada (lançou, ou recusou escrita): abre/mantém o aviso.
   * O `motivo` é detalhe técnico: vai só para o LOG.
   */
  | { estado: "falhou"; motivo: string }
  /** A batida foi aplicada por inteiro: o incidente — se havia — deixou de valer. */
  | { estado: "saudavel" };

/** Sincroniza o aviso da Central com o desfecho de UMA batida. */
export async function sincronizarAvisoDoAgendador(
  admin: SupabaseClient,
  estado: EstadoDoAgendador,
  log: Logger,
): Promise<void> {
  try {
    if (estado.estado === "saudavel") {
      // LER ANTES DE ESCREVER (#3695). Sem aviso aberto não há o que fechar, e
      // o PATCH incondicional custava uma escrita por minuto na Central de uma …
      const { data: abertos, error: erroLeitura } = await admin
        .from("agent_inbox_items")
        .select("id")
        .eq("kind", KIND_DO_AVISO)
        .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
        .eq("status", "open")
        .limit(1);
      if (erroLeitura) throw new Error(`read open notifications: ${erroLeitura.message}`);
      if ((abertos ?? []).length === 0) return;

      const { error } = await admin
        .from("agent_inbox_items")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .eq("kind", KIND_DO_AVISO)
        .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
        .eq("status", "open");
      if (error) throw new Error(`resolve notification: ${error.message}`);
      return;
    }

    // Um aviso por organização — a falha da batida vale para a instalação toda,
    // e a Central é tenant-aware. Nunca um por canal (critério 6).
    const { data: organizacoes, error: erroOrganizacoes } = await admin
      .from("organizations")
      .select("id");
    if (erroOrganizacoes) throw new Error(`list organizations: ${erroOrganizacoes.message}`);

    const ids = (organizacoes ?? []).map((o) => o.id as string).filter(Boolean);
    if (ids.length === 0) return;

    const { data: existentes, error: erroExistentes } = await admin
      .from("agent_inbox_items")
      .select("organization_id")
      .eq("kind", KIND_DO_AVISO)
      .eq("title", TITULO_DO_AVISO_DO_AGENDADOR)
      .eq("status", "open");
    if (erroExistentes) throw new Error(`list existing notifications: ${erroExistentes.message}`);

    const jaAvisadas = new Set(
      (existentes ?? [])
        .map((item) => item.organization_id as string | null)
        .filter((id): id is string => typeof id === "string"),
    );
    const faltantes = ids.filter((id) => !jaAvisadas.has(id));
    if (faltantes.length === 0) return;

    const { error: erroInsert } = await admin.from("agent_inbox_items").insert(
      faltantes.map((organization_id) => ({
        organization_id,
        kind: KIND_DO_AVISO,
        severity: "warn" as const,
        title: TITULO_DO_AVISO_DO_AGENDADOR,
        body: CORPO_DO_AVISO_DO_AGENDADOR,
        ref_kind: null,
        ref_id: null,
      })),
    );
    if (erroInsert) throw new Error(`open notification: ${erroInsert.message}`);
    log.info("[channel-pause-scheduler] aviso do agendador aberto na Central", {
      organizacoes: faltantes.length,
      motivo: estado.motivo.slice(0, 300),
    });
  } catch (err) {
    // `warn`, e não `error`: o aviso na Central é acessório. O incidente da
    // batida já tem o seu `log.error` (ou o 500 da rota);
    log.warn("[channel-pause-scheduler] falhei ao sincronizar o aviso do agendador na Central", {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    });
  }
}
