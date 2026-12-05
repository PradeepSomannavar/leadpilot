import type { SupabaseClient } from "@supabase/supabase-js";

import type { Db } from "@/lib/db";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { normalizarTexto } from "@/lib/opt-out/deteccao";
import { criarTarefaInterna } from "@/lib/tarefas/criar-tarefa";
import { ORIGEM_ADIAMENTO_DA_PROSPECCAO } from "@/lib/tarefas/vocabulario-de-origem";

export const JANELA_DA_ULTIMA_ABORDAGEM_MS = 30 * 24 * 60 * 60 * 1000;

export interface JanelaDaProspeccao {
  negocioAberto: { id: string; ownerUserId: string | null } | null;
  ultimaAbordagemEm: string | null;
}

export function dentroDaJanelaDaProspeccao(window: JanelaDaProspeccao, nowMs: number): boolean {
  if (window.negocioAberto) return true;
  const outreach = window.ultimaAbordagemEm ? Date.parse(window.ultimaAbordagemEm) : Number.NaN;
  return !Number.isNaN(outreach) && nowMs - outreach <= JANELA_DA_ULTIMA_ABORDAGEM_MS;
}

export async function lerJanelaDaProspeccao(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
): Promise<JanelaDaProspeccao | null> {
  const [leads, outreachMessages] = await Promise.all([
    admin
      .from("crm_leads")
      .select("id, owner_user_id")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .eq("source", "prospecting")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(1),
    admin
      .from("prospecting_candidates")
      .select("attempted_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .in("status", ["sending", "sent"])
      .not("attempted_at", "is", null)
      .order("attempted_at", { ascending: false })
      .limit(1),
  ]);
  if (leads.error || outreachMessages.error) return null;
  const lead = ((leads.data ?? []) as Array<{ id: string; owner_user_id?: string | null }>)[0];
  const outreachLocal = ((outreachMessages.data ?? []) as Array<{ attempted_at: string | null }>)[0];
  return {
    negocioAberto: lead ? { id: lead.id, ownerUserId: lead.owner_user_id ?? null } : null,
    ultimaAbordagemEm: outreachLocal?.attempted_at ?? null,
  };
}

export const TITULO_DA_RETOMADA = "Follow up on prospecting: {{contact.name}} asked to talk later";

export function prazoDaRetomadaEmDias(text: string): number {
  return /\b(?:semana\s+que\s+(?:vem|viene)|proxima\s+semana|mais\s+tarde|mas\s+tarde)\b/u.test(
    normalizarTexto(text),
  )
    ? 7
    : 30;
}

export interface PedidoDeRetomada {
  organizationId: string;
  contactId: string;
  texto: string;
  negocio: JanelaDaProspeccao["negocioAberto"];
  atendenteDaConversa: string | null;
  requestId: string;
}

export type ResultadoDaRetomada =
  | { criada: true; tarefaId: string }
  | { criada: false; motivo: "sem_responsavel" | "ja_tem_tarefa_aberta" }
  | { criada: false; motivo: "falha"; erro: string };

const SQL_OF_OWNER = `
  with candidatos as (
    select array_remove(array[
      $3::uuid,
      $4::uuid,
      (select carteira_user_id from contacts where organization_id = $1 and id = $2)
    ], null) as ids
  )
  select u.user_id
    from user_organizations u, candidatos c
   where u.organization_id = $1
     and u.revoked_at is null
     and u.role <> 'viewer'
     and (u.user_id = any(c.ids) or u.role = 'admin')
   order by array_position(c.ids, u.user_id) nulls last, u.created_at
   limit 1`;

export async function criarTarefaDeRetomada(db: Db, request: PedidoDeRetomada): Promise<ResultadoDaRetomada> {
  try {
    const owner = await db.queryOne<{ user_id: string }>(SQL_OF_OWNER, [
      request.organizationId,
      request.contactId,
      request.negocio?.ownerUserId ?? null,
      request.atendenteDaConversa,
    ]);
    if (!owner) return { criada: false, motivo: "sem_responsavel" };

    const open = await db.queryOne<{ id: string }>(
      `select id from crm_tasks
        where organization_id = $1 and contact_id = $2 and assigned_to = $3
          and status in ('pending', 'in_progress')
        limit 1`,
      [request.organizationId, request.contactId, owner.user_id],
    );
    if (open) return { criada: false, motivo: "ja_tem_tarefa_aberta" };

    const org = await db.queryOne<{ locale: string | null }>(
      "select locale from organizations where id = $1",
      [request.organizationId],
    );
    const r = await criarTarefaInterna(db, {
      organizationId: request.organizationId,
      titulo: translate(TITULO_DA_RETOMADA, normalizeLanguage(org?.locale)),
      venceEmDias: prazoDaRetomadaEmDias(request.texto),
      atribuirA: { usuario_id: owner.user_id },
      prioridade: "medium",
      leadId: request.negocio?.id ?? null,
      contactId: request.contactId,
      origem: ORIGEM_ADIAMENTO_DA_PROSPECCAO,
      requestId: request.requestId,
    });
    if (r.ok) return { criada: true, tarefaId: r.tarefa_id };
    return { criada: false, motivo: "falha", erro: r.erro ?? r.codigo };
  } catch (err) {
    return { criada: false, motivo: "falha", erro: err instanceof Error ? err.message.slice(0, 160) : "desconhecido" };
  }
}
