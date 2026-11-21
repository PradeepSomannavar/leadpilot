import type { createClient } from "@/lib/supabase/server";
import type { TimelineItem, TimelineItemView } from "@/lib/types/contacts";

/** As peças que as DUAS timelines compartilham — a do contato e a do lead. */
export const TIMELINE_COL_LIST = [
  "id",
  "organization_id",
  "lead_id",
  "contact_id",
  "source_module",
  "source_id",
  "type",
  "payload",
  "metadata",
  "performed_at",
  "performed_by_user_id",
  "actor_kind",
  "actor_agent_id",
  "reason",
  "evidence",
] as const satisfies readonly (keyof TimelineItem)[];

/** O PORTÃO, em tempo de compilação — o comentário acima virou regra executável. */
type ColunasPedidas = (typeof TIMELINE_COL_LIST)[number];
type Faltando = Exclude<keyof TimelineItem, ColunasPedidas>;
const _todoCampoDoTipoEstaNoSelect: Faltando extends never
  ? true
  : ["TIMELINE_COL_LIST não pede estes campos de TimelineItem:", Faltando] = true;
void _todoCampoDoTipoEstaNoSelect;

export const TIMELINE_COLS = TIMELINE_COL_LIST.join(", ");

export interface Cursor {
  performed_at: string;
  id: string;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}
export function decodeCursor(raw: string): Cursor | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as Cursor;
    if (typeof parsed.id !== "string" || typeof parsed.performed_at !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** O EIXO do dossiê: quais atividades pertencem a ESTE negócio. */
export function eixoDoDossie(leadId: string, contactId: string | null): string | null {
  if (!contactId) return null; // sem contato o lado 2 não existe: quem chama usa igualdade simples
  return `lead_id.eq.${leadId},and(contact_id.eq.${contactId},lead_id.is.null)`;
}

/** O eixo da ORGANIZAÇÃO, colado na frente do resto do filtro. */
function comOrganizacao(orgId: string, condicao: string): string {
  return `and(organization_id.eq.${orgId},${condicao})`;
}

/** O filtro da PRIMEIRA página: organização dona + eixo do dossiê. */
export function filtroDaPagina(orgId: string, leadId: string, contactId: string | null): string {
  const eixo = eixoDoDossie(leadId, contactId);
  return comOrganizacao(orgId, eixo ? `or(${eixo})` : `lead_id.eq.${leadId}`);
}

/** O filtro do CURSOR: mesma empresa + a chave da paginação. */
export function filtroDoCursor(orgId: string, cursor: Cursor): string {
  const depoisDoUltimo = `or(performed_at.lt.${cursor.performed_at},and(performed_at.eq.${cursor.performed_at},id.lt.${cursor.id}))`;
  return comOrganizacao(orgId, depoisDoUltimo);
}

/** Anexa o nome do agente e da pessoa que agiram, para a linha não dizer só "Agente". */
export async function comNomeDoAtor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  rows: TimelineItem[],
): Promise<TimelineItemView[]> {
  const agentIds = [...new Set(rows.map((r) => r.actor_agent_id).filter((v): v is string => !!v))];
  const userIds = [...new Set(rows.map((r) => r.performed_by_user_id).filter((v): v is string => !!v))];

  const nomeAgente = new Map<string, string>();
  if (agentIds.length > 0) {
    const { data } = await supabase.from("ai_agents").select("id, name").in("id", agentIds);
    for (const a of (data ?? []) as Array<{ id: string; name: string }>) nomeAgente.set(a.id, a.name);
  }

  const nomeUsuario = new Map<string, string>();
  if (userIds.length > 0) {
    // ⚠️ IMPORTS TARDIOS, E NÃO É ESTILO: os DOIS módulos abaixo importam
    // `@/lib/env`, que VALIDA o ambiente no topo e LANÇA se faltar variável. …
    const { nomesDosAtendentes } = await import("@/lib/users/nome-do-atendente");
    for (const [id, nome] of await nomesDosAtendentes(orgId, userIds)) {
      if (typeof nome === "string" && nome.trim() !== "") nomeUsuario.set(id, nome);
    }
  }

  return rows.map((r) => ({
    ...r,
    actor_agent_name: r.actor_agent_id ? (nomeAgente.get(r.actor_agent_id) ?? null) : null,
    actor_user_name: r.performed_by_user_id
      ? (nomeUsuario.get(r.performed_by_user_id) ?? null)
      : null,
  }));
}

