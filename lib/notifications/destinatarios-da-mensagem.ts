
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  corpoTemTexto,
  lerFiltroDePalavraChave,
} from "@/lib/agent-engine/agent/palavra-chave-do-gatilho";
import { agenteAtende, type FatosDoAgente } from "@/lib/ai/agents/no-ar";
import { decidirElegibilidadeDaConversaViaSupabase } from "@/lib/ai/elegibilidade/consulta-supabase";
import { ttlDaAutorizacaoMs } from "@/lib/ai/elegibilidade/gate";
import { comandoDaConversa } from "@/lib/inbox/comando-da-conversa";
import { resolverRoteamentoPorNumero } from "@/lib/routing/decide";
import { estaDePlantao } from "@/lib/routing/eligibility";
import { carregarRegraDoNumero } from "@/lib/routing/worker";
import { availabilityScheduleSchema, routingConfigSchema } from "@/lib/schemas/routing";

export type DestinatariosDaMensagem =
  | { tipo: "todos" }
  | { tipo: "restrito"; userIds: string[] }
  | { tipo: "ninguem" };

export interface FatosDaAtribuicao {

  atribuidoA: string | null;
  /** `owner_user_id` de cada negócio ABERTO do contato (nulos permitidos). */
  donosDeNegocioAberto: ReadonlyArray<string | null>;
  /** user_ids dos administradores da organização com vínculo ativo. */
  admins: ReadonlyArray<string>;

  iaConduz?: boolean;

  filaDistribuida?: { dePlantao: ReadonlyArray<string>; gestores: ReadonlyArray<string> } | null;
}

/** Os responsáveis pela conversa, pela precedência do cabeçalho. Vazio = sem dono. */
export function responsaveisDaConversa(
  facts: Pick<FatosDaAtribuicao, "atribuidoA" | "donosDeNegocioAberto">,
): string[] {
  if (facts.atribuidoA) return [facts.atribuidoA];
  const owners = facts.donosDeNegocioAberto.filter((d): d is string => typeof d === "string" && d.length > 0);
  return [...new Set(owners)];
}


export function destinatariosDaMensagem(facts: FatosDaAtribuicao): DestinatariosDaMensagem {
  if (facts.atribuidoA) {
    return { tipo: "restrito", userIds: [...new Set([facts.atribuidoA, ...facts.admins])] };
  }
  if (facts.iaConduz) return { tipo: "ninguem" };
  const assignees = responsaveisDaConversa(facts);
  if (assignees.length > 0) {
    return { tipo: "restrito", userIds: [...new Set([...assignees, ...facts.admins])] };
  }
  const queue = facts.filaDistribuida;
  // Lista de gestores vazia não deveria acontecer; se acontecer, a fila avisa

  const target = queue ? (queue.dePlantao.length > 0 ? queue.dePlantao : queue.gestores) : [];
  if (target.length > 0) return { tipo: "restrito", userIds: [...new Set(target)] };
  return { tipo: "todos" };
}


export function usuarioRecebeAviso(recipients: DestinatariosDaMensagem, userId: string): boolean {
  if (recipients.tipo === "ninguem") return false;
  return recipients.tipo === "todos" || recipients.userIds.includes(userId);
}



type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;


export interface LeitorDeAtribuicao {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
}

/**
 * Lê os fatos e decide. Quem chama passa um client que ENXERGA tudo da
 * organização (service role):
 */
export async function carregarDestinatariosDaMensagem(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  contactId: string | null = null,
  now: Date = new Date(),
): Promise<DestinatariosDaMensagem | null> {
  const conv = (await (db
    .from("conversations")
    .select("assigned_to_user_id, contact_id, is_group, status, bot_silenced_until, channel_session_id, service_started_at")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle() as Result<ConversationRead>));
  if (conv.error) throw new Error(conv.error.message);
  if (!conv.data) return null;
  // Grupo nunca é restrito: o aviso de grupo é da organização inteira.
  if (conv.data.is_group) return { tipo: "todos" };

  let owners: Array<string | null> = [];
  const contact = contactId ?? conv.data.contact_id;


  if (!conv.data.assigned_to_user_id && (await aiLeads(db, organizationId, conversationId, conv.data, contact, now))) {
    return { tipo: "ninguem" };
  }
  if (!conv.data.assigned_to_user_id && contact) {
    const leads = await (db
      .from("crm_leads")
      .select("owner_user_id")
      .eq("organization_id", organizationId)
      .eq("contact_id", contact)
      .eq("status", "open") as Result<Array<{ owner_user_id: string | null }>>);
    if (leads.error) throw new Error(leads.error.message);
    owners = (leads.data ?? []).map((l) => l.owner_user_id);
  }


  if (responsaveisDaConversa({ atribuidoA: conv.data.assigned_to_user_id, donosDeNegocioAberto: owners }).length === 0) {
    return destinatariosDaMensagem({
      atribuidoA: null,
      donosDeNegocioAberto: [],
      admins: [],
      filaDistribuida: await queueDistributed(db, organizationId, conv.data.channel_session_id, now),
    });
  }
  const admins = await (db
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("role", "admin")
    .is("revoked_at", null) as Result<Array<{ user_id: string }>>);
  if (admins.error) throw new Error(admins.error.message);

  return destinatariosDaMensagem({
    atribuidoA: conv.data.assigned_to_user_id,
    donosDeNegocioAberto: owners,
    admins: (admins.data ?? []).map((a) => a.user_id),
  });
}

interface ConversationRead {
  assigned_to_user_id: string | null;
  contact_id: string | null;
  is_group: boolean | null;
  status: string;
  bot_silenced_until: string | null;
  channel_session_id: string | null;

  service_started_at?: string | null;
}


async function aiLeads(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  conv: ConversationRead,
  contact: string | null,
  now: Date,
): Promise<boolean> {
  const facts = {
    status: conv.status,
    assigned_to_user_id: conv.assigned_to_user_id,
    bot_silenced_until: conv.bot_silenced_until,
    is_group: conv.is_group,
    automaticoDaOrg: true,
  };
  if (comandoDaConversa(facts, now).comando.quem !== "automatico") return false;

  let contactRead: { force_human: boolean | null; is_blocked: boolean | null } | null = null;
  if (contact) {
    const c = await (db
      .from("contacts")
      .select("force_human, is_blocked")
      .eq("id", contact)
      .eq("organization_id", organizationId)
      .maybeSingle() as Result<{ force_human: boolean | null; is_blocked: boolean | null }>);
    if (c.error) throw new Error(c.error.message);
    contactRead = c.data;
  }
  const withContact = { ...facts, force_human: contactRead?.force_human, is_blocked: contactRead?.is_blocked };
  if (comandoDaConversa(withContact, now).comando.quem !== "automatico") return false;

  if (!(await aiServesInNumber(db, organizationId, conversationId, conv.channel_session_id, conv.service_started_at ?? null))) return false;

  const elegib = await decidirElegibilidadeDaConversaViaSupabase(db as Pick<SupabaseClient, "from">, {
    organizationId,
    conversationId,
    agora: now,
    ttlMs: ttlDaAutorizacaoMs(process.env),
  });
  return elegib?.permite === true;
}


async function aiServesInNumber(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  channelSessionId: string | null,
  serviceStartedAt: string | null,
): Promise<boolean> {
  if (!channelSessionId) return false;
  const agents = await (db
    .from("ai_agents")
    .select("id, kind, is_active, paused_at, published_version_id, archived_at, operation_mode")
    .eq("organization_id", organizationId)
    .is("archived_at", null) as Result<Array<FatosDoAgente & { id: string; operation_mode: string }>>);
  if (agents.error) return false;
  const inOnline = (agents.data ?? []).filter((a) => agenteAtende(a) && a.operation_mode !== "assisted");
  if (inOnline.length === 0) return false;

  const versions = await (db
    .from("ai_agent_versions")
    .select("id, channel_session_id, trigger_config")
    .eq("organization_id", organizationId)
    .eq("status", "published")
    .in("id", inOnline.map((a) => a.published_version_id)) as Result<Array<{ id: string; channel_session_id: string | null; trigger_config: unknown }>>);
  if (versions.error) return false;
  const numberOfVersion = new Map((versions.data ?? []).map((v) => [v.id, v.channel_session_id]));
  const filterOfVersion = new Map((versions.data ?? []).map((v) => [v.id, lerFiltroDePalavraChave(v.trigger_config)]));
  const body = [...filterOfVersion.values()].some((f) => f !== null)
    ? await bodyOfLastReceived(db, organizationId, conversationId)
    : null;
  const execute: Array<FatosDoAgente & { id: string; operation_mode: string }> = [];
  for (const a of inOnline) {
    const version = a.published_version_id ?? "";
    if (!numberOfVersion.has(version)) continue;
    const filter = filterOfVersion.get(version) ?? null;
    // Sem filtro preenchido (regex torta ou campo vazio vira `null`), o

    if (filter === null || (typeof body === "string" && corpoTemTexto(body) && filter.test(body))) {
      execute.push(a);
      continue;
    }


    if (await agentAlreadyRespondedInCustomerService(db, organizationId, conversationId, a.id, serviceStartedAt)) {
      execute.push(a);
    }
  }
  if (execute.some((a) => numberOfVersion.get(a.published_version_id ?? "") === channelSessionId)) return true;
  if (execute.length === 0) return false;
  const idsThatExecute = new Set(execute.map((a) => a.id));

  const routers = await (db
    .from("ai_routers")
    .select("id, fallback_agent_id")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .eq("is_active", true) as Result<Array<{ id: string; fallback_agent_id: string | null }>>);
  if (routers.error || !routers.data?.length) return false;
  if (routers.data.some((r) => r.fallback_agent_id != null && idsThatExecute.has(r.fallback_agent_id))) return true;

  const members = await (db
    .from("ai_router_members")
    .select("agent_id")
    .eq("organization_id", organizationId)
    .in("router_id", routers.data.map((r) => r.id)) as Result<Array<{ agent_id: string }>>);
  return !members.error && (members.data ?? []).some((m) => idsThatExecute.has(m.agent_id));
}


async function bodyOfLastReceived(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
): Promise<string | null | undefined> {
  const m = await (db
    .from("messages")
    .select("body")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "inbound")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle() as Result<{ body: string | null }>);
  if (m.error) return undefined;
  return m.data?.body ?? null;
}


async function agentAlreadyRespondedInCustomerService(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  agentId: string,
  serviceStartedAt: string | null,
): Promise<boolean> {
  const base = db
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .eq("sent_via", "ai")
    .eq("metadata->>ai_actor_id", agentId)
    .neq("status", "failed");
  const q = serviceStartedAt ? base.gte("sent_at", serviceStartedAt) : base;
  const r = await (q.limit(1).maybeSingle() as Result<{ id: string }>);
  if (r.error) return false;
  return r.data != null;
}


async function queueDistributed(
  db: LeitorDeAtribuicao,
  organizationId: string,
  channelSessionId: string | null,
  now: Date,
): Promise<{ dePlantao: string[]; gestores: string[] } | null> {
  const org = await (db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle() as Result<{ settings: unknown }>);
  if (org.error) throw new Error(org.error.message);
  const settings = (org.data?.settings ?? {}) as { routing?: unknown };
  const rule = await carregarRegraDoNumero(db as Pick<SupabaseClient, "from">, organizationId, channelSessionId);
  const { mode } = resolverRoteamentoPorNumero(routingConfigSchema.parse(settings.routing ?? {}), rule);
  if (mode !== "round_robin" && mode !== "load") return null;

  const allowed = await assigneesOfChannel(db, organizationId, channelSessionId);
  const members = await (db
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .is("revoked_at", null)
    .in("role", ["agent", "manager", "admin"]) as Result<Array<{ user_id: string; role: string }>>);
  if (members.error) throw new Error(members.error.message);
  const active = new Set((members.data ?? []).map((m) => m.user_id));
  const managers = (members.data ?? []).filter((m) => m.role === "manager" || m.role === "admin").map((m) => m.user_id);

  const available = await (db
    .from("attendant_availability")
    .select("user_id, schedule")
    .eq("organization_id", organizationId)
    .eq("is_available", true) as Result<Array<{ user_id: string; schedule: unknown }>>);
  if (available.error) throw new Error(available.error.message);
  const ofOnDuty = (available.data ?? [])
    .filter((d) => active.has(d.user_id) && (allowed === null || allowed.has(d.user_id)))
    .filter((d) =>
      estaDePlantao({ isAvailable: true, schedule: availabilityScheduleSchema.parse(d.schedule ?? {}) }, now),
    )
    .map((d) => d.user_id);
  return { dePlantao: ofOnDuty, gestores: managers };
}


async function assigneesOfChannel(
  db: LeitorDeAtribuicao,
  organizationId: string,
  channelSessionId: string | null,
): Promise<Set<string> | null> {
  if (!channelSessionId) return null;
  const policy = await (db
    .from("channel_routing_policies")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .maybeSingle() as Result<{ id: string }>);
  if (policy.error) throw new Error(policy.error.message);
  if (!policy.data) return null;
  const resp = await (db
    .from("channel_routing_responsibles")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("policy_id", policy.data.id) as Result<Array<{ user_id: string }>>);
  if (resp.error) throw new Error(resp.error.message);
  return new Set((resp.data ?? []).map((r) => r.user_id));
}
