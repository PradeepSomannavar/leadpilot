import { serviceForEvent } from "@/lib/atendimento/origem";
/**
 * Gatilho de ETAPA DO FUNIL (`trigger_config.kind='stage_change'`) — o
 * follow-up passa a nascer sozinho quando o negócio entra numa etapa escolhida.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { eventoDaIaNoAssistido } from "@/lib/automation/parada-no-assistido";
import { flowGraphSchema } from "./graph-schema";
import { triggerConfigSchema } from "./api-schemas";
import {
  decidirAgenteDoEnrollmentAutomatico,
  noDeGatilhoDoGrafo,
  type FollowupGateDb,
  type NoDeGatilho,
} from "./agent-followup-gate";

/** O evento que este produtor consome. Constante porque o handler e os testes
 *  precisam do MESMO literal — duas cópias divergiriam no primeiro ajuste. */
export const EVENTO_DE_ETAPA = "lead.stage_changed";

/** Um pointer ativo armado por etapa, já com a etapa que ele espera. */
export interface PointerDeEtapa {
  id: string;
  organization_id: string;
  active_version_id: string;
  stage_id: string;
}

/** A linha de `followup_flow_pointers` que a regra de seleção lê — `status='active'` já veio recortado no SQL. */
export interface LinhaDePointer {
  active_version_id: string | null;
  trigger_config: unknown;
  surface?: string | null;
}

/**
 * A etapa que este pointer arma por `stage_change` — `null` quando ele não arma
 * nenhuma.
 */
export function etapaQueOPointerArma(row: LinhaDePointer): string | null {
  // Roteiro de atendimento (0394) é do turno, nunca do relógio: o banco
  // já o prende em gatilho manual, e este corte é a segunda porta.
  if (!row.active_version_id || row.surface === "atendimento") return null;
  // O parse é o MESMO schema do publish — um `trigger_config` que não
  // passa nele não arma nada, em vez de armar torto.
  const parsed = triggerConfigSchema.safeParse(row.trigger_config);
  if (!parsed.success || parsed.data.kind !== "stage_change") return null;
  return parsed.data.params.stage_id;
}

/** Interface estreita de DB — mesma doutrina de `SilenceSweepDb`/`ReactivityAdminClient`: */
export interface GatilhoEtapaDb {
  /** Pointers `status='active'` da org com `trigger_config.kind='stage_change'`. */
  carregaPointersDeEtapa(orgId: string): Promise<PointerDeEtapa[]>;
  /** `contact_id` do negócio — `null` quando o negócio não tem contato (coluna é nullable). */
  carregaContatoDoNegocio(orgId: string, leadId: string): Promise<string | null>;
  /** id do nó `trigger` do grafo pinado; `null` se a version sumiu (defensivo). */
  carregaNoDeGatilho(orgId: string, versionId: string): Promise<NoDeGatilho | null>;
  /** `inserted:false` = 23505 (contato já vivo em algum fluxo) → skip silencioso. */
  insereEnrollment(input: {
    service_origin?: unknown;
    event_id?: string;
    organization_id: string;
    pointer_id: string;
    version_id: string;
    contact_id: string;
    current_node_id: string;
    /**
     * ⚠️ OMITIDO DE PROPÓSITO quando o enrollment nasce vencido — e é sempre o
     * caso deste produtor.
     */
    next_eval_at?: string;
    agent_id: string | null;
  }): Promise<{ inserted: boolean; id: string | null; reason?: "stale_origin" }>;
  /** A linha de proveniência na timeline do enrollment. */
  insereEventoDoEnrollment(evento: {
    organization_id: string;
    enrollment_id: string;
    node_id: string;
    event_type: string;
    payload: Record<string, unknown>;
    idempotency_key: string;
  }): Promise<void>;
}

export interface GatilhoEtapaSummary {
  /** `false` = evento não utilizável por este produtor (sem etapa de destino, sem negócio). */
  matched: boolean;
  pointers_armados: number;
  pointers_barrados_pelo_gate: number;
  enrolled: number;
  skipped_existing: number;
  skipped_stale_origin?: number;
  /** A IA moveu no modo assistido: a sequência espera alguém inscrever (doc 301 = B). */
  parados_no_assistido?: number;
  /** Negócio entrou na etapa mas não tem contato — não há a quem escrever. Contado, nunca calado. */
  sem_contato: number;
}

export interface GatilhoEtapaDeps {
  db: GatilhoEtapaDb;
  gateDb: FollowupGateDb;
  clock: () => Date;
}

function textoOuNulo(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function vazio(): GatilhoEtapaSummary {
  return {
    matched: false,
    pointers_armados: 0,
    pointers_barrados_pelo_gate: 0,
    enrolled: 0,
    skipped_existing: 0,
    sem_contato: 0,
  };
}

/**
 * Aplica UMA linha de `lead.stage_changed`. Chamado pelo adapter do dispatcher
 * (`gatilho-etapa.handler.ts`) e diretamente pelos testes contra Postgres real.
 */
export async function aplicaGatilhoDeEtapa(
  deps: GatilhoEtapaDeps,
  row: EventRow,
): Promise<GatilhoEtapaSummary> {
  const summary = vazio();
  if (row.event_type !== EVENTO_DE_ETAPA) return summary;

  const etapaDestino = textoOuNulo(row.payload.to_stage_id);
  const negocioId = textoOuNulo(row.entity_id);
  // Sem etapa de destino ou sem negócio o evento não descreve o fato que este
  // gatilho espera.
  if (!etapaDestino || !negocioId) return summary;
  summary.matched = true;

  const armados = (await deps.db.carregaPointersDeEtapa(row.organization_id)).filter(
    (p) => p.stage_id === etapaDestino,
  );
  summary.pointers_armados = armados.length;
  // Sai ANTES de consultar o negócio: a esmagadora maioria das mudanças de
  // etapa não tem fluxo armado, e uma ida ao banco por card arrastado seria …
  if (armados.length === 0) return summary;

  const contatoId = await deps.db.carregaContatoDoNegocio(row.organization_id, negocioId);
  if (!contatoId) {
    summary.sem_contato = armados.length;
    return summary;
  }

  // Doc 301 = B: a IA moveu o card no modo ASSISTIDO (ou a regra que rodou por
  // causa dela). Sequência fala com o cliente, então não inscreve:
  if (eventoDaIaNoAssistido(row)) {
    summary.parados_no_assistido = armados.length;
    return summary;
  }

  for (const pointer of armados) {
    const noDeGatilho = await deps.db.carregaNoDeGatilho(row.organization_id, pointer.active_version_id);
    if (!noDeGatilho) continue;
    // #3852: este produtor NÃO passa o canal, e é deliberado. O evento
    // `lead.stage_changed` não carrega conversa:
    const { agentId, barrado } = await decidirAgenteDoEnrollmentAutomatico(
      deps.gateDb,
      row.organization_id,
      pointer.id,
      noDeGatilho.pedeAgente,
    );
    if (barrado) {
      summary.pointers_barrados_pelo_gate++;
      continue;
    }

    const { inserted, id, reason } = await deps.db.insereEnrollment({
      service_origin: row.payload.service_origin,
      event_id: row.id,
      organization_id: row.organization_id,
      pointer_id: pointer.id,
      version_id: pointer.active_version_id,
      contact_id: contatoId,
      current_node_id: noDeGatilho.id,
      // `next_eval_at` NÃO vai: o default do banco decide. Ver o comentário na
      // interface e a migration 0147.
      agent_id: agentId,
    });
    if (!inserted) {
      if (reason === "stale_origin") summary.skipped_stale_origin = (summary.skipped_stale_origin ?? 0) + 1;
      else summary.skipped_existing++;
      continue;
    }
    summary.enrolled++;

    if (id) {
      // A proveniência é o que faz a fila conseguir responder "por que este
      // contato está aqui?". Chave idempotente pela linha do event_log:
      await deps.db.insereEventoDoEnrollment({
        organization_id: row.organization_id,
        enrollment_id: id,
        node_id: noDeGatilho.id,
        event_type: "enrolled_by_stage_change",
        payload: {
          lead_id: negocioId,
          from_stage_id: textoOuNulo(row.payload.from_stage_id),
          to_stage_id: etapaDestino,
          event_log_id: row.id,
        },
        idempotency_key: `gatilho-etapa:${row.id}`,
      });
    }
  }

  return summary;
}

// Adapter de produção — `GatilhoEtapaDb` sobre o client service-role real.

export function createSupabaseGatilhoEtapaDb(admin: SupabaseClient): GatilhoEtapaDb {
  return {
    async carregaPointersDeEtapa(orgId) {
      const { data, error } = await admin
        .from("followup_flow_pointers")
        .select("id, organization_id, active_version_id, trigger_config, surface")
        .eq("organization_id", orgId)
        .eq("status", "active")
        .not("active_version_id", "is", null);
      if (error) throw new Error(error.message);

      const pointers: PointerDeEtapa[] = [];
      for (const row of (data ?? []) as Array<{
        id: string;
        organization_id: string;
        active_version_id: string | null;
        trigger_config: unknown;
        surface?: string | null;
      }>) {
        const stageId = etapaQueOPointerArma(row);
        if (!stageId || !row.active_version_id) continue;
        pointers.push({
          id: row.id,
          organization_id: row.organization_id,
          active_version_id: row.active_version_id,
          stage_id: stageId,
        });
      }
      return pointers;
    },

    async carregaContatoDoNegocio(orgId, leadId) {
      const { data, error } = await admin
        .from("crm_leads")
        .select("contact_id")
        .eq("id", leadId)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data?.contact_id ?? null;
    },

    async carregaNoDeGatilho(orgId, versionId) {
      const { data, error } = await admin
        .from("followup_flow_versions")
        .select("graph")
        .eq("organization_id", orgId)
        .eq("id", versionId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const graph = flowGraphSchema.parse(data.graph);
      return noDeGatilhoDoGrafo(graph);
    },

    async insereEnrollment(input) {
      const { service_origin: _origin, event_id, ...values } = input;
      const boundary = event_id ? await serviceForEvent(admin, input.organization_id, event_id, input.contact_id) : null;
      if (!boundary) return { inserted: false, id: null, reason: "stale_origin" };
      // O `.select("id")` não é enfeite: sem o id não há linha de proveniência,
      // e o enrollment apareceria na fila sem dizer de onde veio.
      const { data, error } = await admin
        .from("followup_enrollments")
        .insert({ ...values, conversation_id: boundary.conversation_id, service_boundary: boundary })
        .select("id")
        .maybeSingle();
      if (error) {
        if (error.code === "23505") return { inserted: false, id: null };
        throw new Error(error.message);
      }
      return { inserted: true, id: (data as { id: string } | null)?.id ?? null };
    },

    async insereEventoDoEnrollment(evento) {
      const { error } = await admin.from("followup_enrollment_events").insert(evento);
      // 23505 aqui é o índice de idempotência (re-drain do mesmo evento):
      // caminho normal, não erro.
      if (error && error.code !== "23505") throw new Error(error.message);
    },
  };
}
