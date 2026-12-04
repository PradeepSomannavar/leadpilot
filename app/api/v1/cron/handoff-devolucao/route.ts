/**
  * GET/POST /api/v1/cron/handoff-devolucao — returns to the AI agent the conversation
  * that stayed with a person and went past the deadline without any sign from them.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  lerPrazoDeDevolucaoMinutos,
  selecionarVencidas,
  type ConversaEmHandoff,
} from "@/lib/escalacao/devolucao-automatica";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Cap of conversations read per run; whatever is left goes into the next one. */
const SCAN_LIMIT = 500;

/** What acts is the product, not a person — `emitLeadActivity` writes as the system. */
const CRON_ACTOR = { type: "webhook_source", id: "cron:handoff-devolucao" } as const;

export interface DevolucaoResultado {
  organizacoes: number;
  examinadas: number;
  devolvidas: number;
  falhas: number;
}

/** The organizations with the deadline enabled. The filter is done in memory on purpose: */
async function deadlinesByOrganization(admin: SupabaseClient): Promise<Map<string, number>> {
  const { data, error } = await admin
    .from("organizations")
    .select("id, settings")
    .not("settings->routing->handoff_return_after_minutes", "is", null);
  if (error) throw new Error(`organizations: ${error.message}`);
  const deadlines = new Map<string, number>();
  for (const row of (data ?? []) as Array<{ id: string; settings: unknown }>) {
    const minutes = lerPrazoDeDevolucaoMinutos(row.settings);
    if (minutes !== null) deadlines.set(row.id, minutes);
  }
  return deadlines;
}

/**
  * Sessions where there is someone to serve: an agent with a published version pointing
  * at the session, or an active router on it.
 */
async function sessionsWithAgent(
  admin: SupabaseClient,
  orgIds: string[],
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const add = (org: string, session: string | null) => {
    if (!session) return;
    const s = out.get(org) ?? new Set<string>();
    s.add(session);
    out.set(org, s);
  };

  const { data: agents, error: agentsError } = await admin
    .from("ai_agents")
    .select("organization_id, published_version_id, ai_agent_versions!ai_agents_published_version_id_fkey(channel_session_id, status)")
    .in("organization_id", orgIds)
    .is("archived_at", null)
    .not("published_version_id", "is", null);
  if (agentsError) throw new Error(`ai_agents: ${agentsError.message}`);
  type VersionRow = { channel_session_id: string | null; status: string };
  // The many-to-one FK embed comes back as an OBJECT at runtime, but the generated
  // types declare it as a list — the dispatcher normalizes it the same way.
  for (const a of (agents ?? []) as unknown as Array<{
    organization_id: string;
    ai_agent_versions: VersionRow | VersionRow[] | null;
  }>) {
    const v = Array.isArray(a.ai_agent_versions) ? (a.ai_agent_versions[0] ?? null) : a.ai_agent_versions;
    if (v && v.status === "published") add(a.organization_id, v.channel_session_id);
  }

  const { data: routers, error: routersError } = await admin
    .from("ai_routers")
    .select("organization_id, channel_session_id")
    .in("organization_id", orgIds)
    .eq("is_active", true);
  if (routersError) throw new Error(`ai_routers: ${routersError.message}`);
  for (const r of (routers ?? []) as Array<{ organization_id: string; channel_session_id: string | null }>) {
    add(r.organization_id, r.channel_session_id);
  }
  return out;
}

export async function devolverHandoffsVencidos(
  admin: SupabaseClient,
  requestId: string,
  now: Date = new Date(),
): Promise<DevolucaoResultado> {
  const deadlineByOrg = await deadlinesByOrganization(admin);
  if (deadlineByOrg.size === 0) return { organizacoes: 0, examinadas: 0, devolvidas: 0, falhas: 0 };
  const orgIds = [...deadlineByOrg.keys()];

  const { data, error } = await admin
    .from("conversations")
    .select(
      "id, organization_id, channel_session_id, status, assignee_kind, assigned_to_user_id, assigned_at, bot_silenced_until, last_handoff_at, last_outbound_at, status_changed_at, metadata",
    )
    .in("organization_id", orgIds)
    .in("status", ["open", "pending", "claimed", "ai_handling"])
      // A WhatsApp group always belongs to a human: automation never serves it, so
      // returning it to an agent would remove it from the human queue without anyone replying.
    .eq("is_group", false)
    .or("bot_silenced_until.eq.infinity,assignee_kind.eq.user,assigned_to_user_id.not.is.null")
    .limit(SCAN_LIMIT);
  if (error) throw new Error(`conversations: ${error.message}`);
  const conversations = (data ?? []) as ConversaEmHandoff[];

  const overdue = selecionarVencidas(conversations, {
    prazoPorOrg: deadlineByOrg,
    sessoesComAgente: await sessionsWithAgent(admin, orgIds),
    agoraMs: now.getTime(),
  });

  let returned = 0;
  let failures = 0;
  for (const { conversa: conversation, minutos: minutes } of overdue) {
    const r = await devolverAtendimentoAoAgente(
      { supabase: admin, organizationId: conversation.organization_id, actor: CRON_ACTOR, requestId },
      { conversationId: conversation.id, origem: { automatica: { minutos: minutes } } },
    );
    if (r.ok) {
      returned++;
      continue;
    }
    // `assignment_conflict` comes out of FOUR points of `devolverAtendimentoAoAgente`
    // and only ONE of them is a race:
    if (r.erro === "assignment_conflict" && r.detalhe === undefined) continue;
    // An EXPECTED refusal, not a failure (issue 2379): the contact is marked "always
    // human service" (`contacts.ai_opt_out`) and that is exactly what the …
    if (r.erro === "contato_sempre_humano") {
      logger.info("[handoff-devolucao] devolução recusada: contato é sempre atendimento humano", {
        conversation_id: conversation.id,
        organization_id: conversation.organization_id,
        requestId,
      });
      continue;
    }
    failures++;
    logger.error("[handoff-devolucao] devolução falhou", {
      conversation_id: conversation.id,
      organization_id: conversation.organization_id,
      erro: r.erro,
      detalhe: r.detalhe,
      requestId,
    });
  }

  return { organizacoes: deadlineByOrg.size, examinadas: conversations.length, devolvidas: returned, falhas: failures };
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let resultado",
  "try",
  "if (resultado.devolvidas > 0 || resultado.falhas > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // THE IDLE FLOOR (#3731): with no conversation in human service there is no handoff to return.
  if (await recursoOcioso("devolucao_de_handoff")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let resultado: DevolucaoResultado;
  try {
    resultado = await devolverHandoffsVencidos(createAdminClient(), requestId);
  } catch (err) {
    logger.error("[handoff-devolucao] varredura falhou", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", "Failed to scan conversations.", 500, { requestId });
  }

  // Each return already audits per conversation (`ai.reactivated_by_agent`, inside the
  // shared function).
  if (resultado.devolvidas > 0 || resultado.falhas > 0) {
    void audit({
      action: "conversation.handoff_auto_return_run",
      organizationId: null,
      bypassedRls: true,
      metadata: { ...resultado },
      requestId,
    });
  }

  return ok(resultado, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
