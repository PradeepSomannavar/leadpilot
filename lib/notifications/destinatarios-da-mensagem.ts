/** Quem é avisado de uma MENSAGEM RECEBIDA (`message.received`, conversa 1:1). */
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
  /** `conversations.assigned_to_user_id`. */
  atribuidoA: string | null;
  /** `owner_user_id` de cada negócio ABERTO do contato (nulos permitidos). */
  donosDeNegocioAberto: ReadonlyArray<string | null>;
  /** user_ids dos administradores da organização com vínculo ativo. */
  admins: ReadonlyArray<string>;
  /** A IA está atendendo esta conversa (regra 2 do cabeçalho). Só vale sem atendente. */
  iaConduz?: boolean;
  /** Distribuição automática no canal (regra 4); `null`/ausente = modo manual. */
  filaDistribuida?: { dePlantao: ReadonlyArray<string>; gestores: ReadonlyArray<string> } | null;
}

/** Os responsáveis pela conversa, pela precedência do cabeçalho. Vazio = sem dono. */
export function responsaveisDaConversa(
  fatos: Pick<FatosDaAtribuicao, "atribuidoA" | "donosDeNegocioAberto">,
): string[] {
  if (fatos.atribuidoA) return [fatos.atribuidoA];
  const donos = fatos.donosDeNegocioAberto.filter((d): d is string => typeof d === "string" && d.length > 0);
  return [...new Set(donos)];
}

/** Decisão pura, na ordem do cabeçalho. */
export function destinatariosDaMensagem(fatos: FatosDaAtribuicao): DestinatariosDaMensagem {
  if (fatos.atribuidoA) {
    return { tipo: "restrito", userIds: [...new Set([fatos.atribuidoA, ...fatos.admins])] };
  }
  if (fatos.iaConduz) return { tipo: "ninguem" };
  const responsaveis = responsaveisDaConversa(fatos);
  if (responsaveis.length > 0) {
    return { tipo: "restrito", userIds: [...new Set([...responsaveis, ...fatos.admins])] };
  }
  const fila = fatos.filaDistribuida;
  // Lista de gestores vazia não deveria acontecer; se acontecer, a fila avisa
  // todos em vez de sumir.
  const alvo = fila ? (fila.dePlantao.length > 0 ? fila.dePlantao : fila.gestores) : [];
  if (alvo.length > 0) return { tipo: "restrito", userIds: [...new Set(alvo)] };
  return { tipo: "todos" };
}

/** Esta pessoa deve ser avisada? */
export function usuarioRecebeAviso(destinatarios: DestinatariosDaMensagem, userId: string): boolean {
  if (destinatarios.tipo === "ninguem") return false;
  return destinatarios.tipo === "todos" || destinatarios.userIds.includes(userId);
}

// Leitura dos fatos no banco

type Resultado<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;

/**
 * O pedaço do supabase-js que a leitura usa. Tipado à mão para o teste passar
 * um stub sem montar o client inteiro — mesmo recurso de `web_push.ts`.
 */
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
  agora: Date = new Date(),
): Promise<DestinatariosDaMensagem | null> {
  const conv = (await (db
    .from("conversations")
    .select("assigned_to_user_id, contact_id, is_group, status, bot_silenced_until, channel_session_id, service_started_at")
    .eq("id", conversationId)
    .eq("organization_id", organizationId)
    .maybeSingle() as Resultado<ConversaLida>));
  if (conv.error) throw new Error(conv.error.message);
  if (!conv.data) return null;
  // Grupo nunca é restrito: o aviso de grupo é da organização inteira.
  if (conv.data.is_group) return { tipo: "todos" };

  let donos: Array<string | null> = [];
  const contato = contactId ?? conv.data.contact_id;
  // Sem atendente, a IA vem antes do dono do negócio (regra 2): conversando
  // com ela, ninguém é avisado, e nem o negócio precisa ser lido.
  if (!conv.data.assigned_to_user_id && (await iaConduz(db, organizationId, conversationId, conv.data, contato, agora))) {
    return { tipo: "ninguem" };
  }
  if (!conv.data.assigned_to_user_id && contato) {
    const leads = await (db
      .from("crm_leads")
      .select("owner_user_id")
      .eq("organization_id", organizationId)
      .eq("contact_id", contato)
      .eq("status", "open") as Resultado<Array<{ owner_user_id: string | null }>>);
    if (leads.error) throw new Error(leads.error.message);
    donos = (leads.data ?? []).map((l) => l.owner_user_id);
  }

  // Sem responsável: a fila. Os admins só são lidos quando há responsável.
  if (responsaveisDaConversa({ atribuidoA: conv.data.assigned_to_user_id, donosDeNegocioAberto: donos }).length === 0) {
    return destinatariosDaMensagem({
      atribuidoA: null,
      donosDeNegocioAberto: [],
      admins: [],
      filaDistribuida: await filaDistribuida(db, organizationId, conv.data.channel_session_id, agora),
    });
  }
  const admins = await (db
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("role", "admin")
    .is("revoked_at", null) as Resultado<Array<{ user_id: string }>>);
  if (admins.error) throw new Error(admins.error.message);

  return destinatariosDaMensagem({
    atribuidoA: conv.data.assigned_to_user_id,
    donosDeNegocioAberto: donos,
    admins: (admins.data ?? []).map((a) => a.user_id),
  });
}

interface ConversaLida {
  assigned_to_user_id: string | null;
  contact_id: string | null;
  is_group: boolean | null;
  status: string;
  bot_silenced_until: string | null;
  channel_session_id: string | null;
  /** Fronteira do atendimento corrente — a âncora do "já engajado" (#3240). */
  service_started_at?: string | null;
}

/**
 * A IA está atendendo? Lê só o necessário, parando assim que a resposta é
 * "não":
 */
async function iaConduz(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  conv: ConversaLida,
  contato: string | null,
  agora: Date,
): Promise<boolean> {
  const fatos = {
    status: conv.status,
    assigned_to_user_id: conv.assigned_to_user_id,
    bot_silenced_until: conv.bot_silenced_until,
    is_group: conv.is_group,
    automaticoDaOrg: true,
  };
  if (comandoDaConversa(fatos, agora).comando.quem !== "automatico") return false;

  let contatoLido: { force_human: boolean | null; is_blocked: boolean | null } | null = null;
  if (contato) {
    const c = await (db
      .from("contacts")
      .select("force_human, is_blocked")
      .eq("id", contato)
      .eq("organization_id", organizationId)
      .maybeSingle() as Resultado<{ force_human: boolean | null; is_blocked: boolean | null }>);
    if (c.error) throw new Error(c.error.message);
    contatoLido = c.data;
  }
  const comContato = { ...fatos, force_human: contatoLido?.force_human, is_blocked: contatoLido?.is_blocked };
  if (comandoDaConversa(comContato, agora).comando.quem !== "automatico") return false;

  if (!(await iaAtendeNoNumero(db, organizationId, conversationId, conv.channel_session_id, conv.service_started_at ?? null))) return false;

  const elegib = await decidirElegibilidadeDaConversaViaSupabase(db as Pick<SupabaseClient, "from">, {
    organizationId,
    conversationId,
    agora,
    ttlMs: ttlDaAutorizacaoMs(process.env),
  });
  return elegib?.permite === true;
}

/**
 * Há agente AUTOMÁTICO no ar que o turno executaria neste número? Os
 * predicados de `haQuemAtendaASessao` (`lib/ai/agents/quem-atende-a-sessao.ts`) …
 */
async function iaAtendeNoNumero(
  db: LeitorDeAtribuicao,
  organizationId: string,
  conversationId: string,
  channelSessionId: string | null,
  serviceStartedAt: string | null,
): Promise<boolean> {
  if (!channelSessionId) return false;
  const agentes = await (db
    .from("ai_agents")
    .select("id, kind, is_active, paused_at, published_version_id, archived_at, operation_mode")
    .eq("organization_id", organizationId)
    .is("archived_at", null) as Resultado<Array<FatosDoAgente & { id: string; operation_mode: string }>>);
  if (agentes.error) return false;
  const noAr = (agentes.data ?? []).filter((a) => agenteAtende(a) && a.operation_mode !== "assisted");
  if (noAr.length === 0) return false;

  const versoes = await (db
    .from("ai_agent_versions")
    .select("id, channel_session_id, trigger_config")
    .eq("organization_id", organizationId)
    .eq("status", "published")
    .in("id", noAr.map((a) => a.published_version_id)) as Resultado<Array<{ id: string; channel_session_id: string | null; trigger_config: unknown }>>);
  if (versoes.error) return false;
  const numeroDaVersao = new Map((versoes.data ?? []).map((v) => [v.id, v.channel_session_id]));
  const filtroDaVersao = new Map((versoes.data ?? []).map((v) => [v.id, lerFiltroDePalavraChave(v.trigger_config)]));
  const corpo = [...filtroDaVersao.values()].some((f) => f !== null)
    ? await corpoDaUltimaRecebida(db, organizationId, conversationId)
    : null;
  const executam: Array<FatosDoAgente & { id: string; operation_mode: string }> = [];
  for (const a of noAr) {
    const versao = a.published_version_id ?? "";
    if (!numeroDaVersao.has(versao)) continue;
    const filtro = filtroDaVersao.get(versao) ?? null;
    // Sem filtro preenchido (regex torta ou campo vazio vira `null`), o
    // agente entra em tudo, como antes. Com texto que casa, o filtro aceita.
    if (filtro === null || (typeof corpo === "string" && corpoTemTexto(corpo) && filtro.test(corpo))) {
      executam.push(a);
      continue;
    }
    // O filtro pulou: a IA só continua respondendo se este agente já falou
    // neste atendimento — a mesma âncora do portão do turno (#3240).
    if (await agenteJaRespondeuNoAtendimento(db, organizationId, conversationId, a.id, serviceStartedAt)) {
      executam.push(a);
    }
  }
  if (executam.some((a) => numeroDaVersao.get(a.published_version_id ?? "") === channelSessionId)) return true;
  if (executam.length === 0) return false;
  const idsQueExecutam = new Set(executam.map((a) => a.id));

  const roteadores = await (db
    .from("ai_routers")
    .select("id, fallback_agent_id")
    .eq("organization_id", organizationId)
    .eq("channel_session_id", channelSessionId)
    .eq("is_active", true) as Resultado<Array<{ id: string; fallback_agent_id: string | null }>>);
  if (roteadores.error || !roteadores.data?.length) return false;
  if (roteadores.data.some((r) => r.fallback_agent_id != null && idsQueExecutam.has(r.fallback_agent_id))) return true;

  const membros = await (db
    .from("ai_router_members")
    .select("agent_id")
    .eq("organization_id", organizationId)
    .in("router_id", roteadores.data.map((r) => r.id)) as Resultado<Array<{ agent_id: string }>>);
  return !membros.error && (membros.data ?? []).some((m) => idsQueExecutam.has(m.agent_id));
}

/**
 * O corpo da última mensagem recebida na conversa (por `sent_at`, a mesma
 * ordem do contexto do turno, `get-lead-context.ts`):
 */
async function corpoDaUltimaRecebida(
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
    .maybeSingle() as Resultado<{ body: string | null }>);
  if (m.error) return undefined;
  return m.data?.body ?? null;
}

/**
 * O agente já enviou algo neste atendimento? A MESMA régua da âncora do
 * portão do turno (`lib/agent-engine/agent/agente-ja-respondeu.ts`, em SQL …
 */
async function agenteJaRespondeuNoAtendimento(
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
  const r = await (q.limit(1).maybeSingle() as Resultado<{ id: string }>);
  if (r.error) return false;
  return r.data != null;
}

/**
 * Com distribuição automática no canal, quem está de plantão e quem gere;
 * no modo manual, `null`. Mesmas fontes do roteador:
 */
async function filaDistribuida(
  db: LeitorDeAtribuicao,
  organizationId: string,
  channelSessionId: string | null,
  agora: Date,
): Promise<{ dePlantao: string[]; gestores: string[] } | null> {
  const org = await (db
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle() as Resultado<{ settings: unknown }>);
  if (org.error) throw new Error(org.error.message);
  const settings = (org.data?.settings ?? {}) as { routing?: unknown };
  const regra = await carregarRegraDoNumero(db as Pick<SupabaseClient, "from">, organizationId, channelSessionId);
  const { mode } = resolverRoteamentoPorNumero(routingConfigSchema.parse(settings.routing ?? {}), regra);
  if (mode !== "round_robin" && mode !== "load") return null;

  const permitidos = await responsaveisDoCanal(db, organizationId, channelSessionId);
  const membros = await (db
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", organizationId)
    .is("revoked_at", null)
    .in("role", ["agent", "manager", "admin"]) as Resultado<Array<{ user_id: string; role: string }>>);
  if (membros.error) throw new Error(membros.error.message);
  const ativos = new Set((membros.data ?? []).map((m) => m.user_id));
  const gestores = (membros.data ?? []).filter((m) => m.role === "manager" || m.role === "admin").map((m) => m.user_id);

  const disponiveis = await (db
    .from("attendant_availability")
    .select("user_id, schedule")
    .eq("organization_id", organizationId)
    .eq("is_available", true) as Resultado<Array<{ user_id: string; schedule: unknown }>>);
  if (disponiveis.error) throw new Error(disponiveis.error.message);
  const dePlantao = (disponiveis.data ?? [])
    .filter((d) => ativos.has(d.user_id) && (permitidos === null || permitidos.has(d.user_id)))
    .filter((d) =>
      estaDePlantao({ isAvailable: true, schedule: availabilityScheduleSchema.parse(d.schedule ?? {}) }, agora),
    )
    .map((d) => d.user_id);
  return { dePlantao, gestores };
}

/** Responsáveis do canal (`channel_routing_responsibles`); `null` = canal sem lista própria. */
async function responsaveisDoCanal(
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
    .maybeSingle() as Resultado<{ id: string }>);
  if (policy.error) throw new Error(policy.error.message);
  if (!policy.data) return null;
  const resp = await (db
    .from("channel_routing_responsibles")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("policy_id", policy.data.id) as Resultado<Array<{ user_id: string }>>);
  if (resp.error) throw new Error(resp.error.message);
  return new Set((resp.data ?? []).map((r) => r.user_id));
}
