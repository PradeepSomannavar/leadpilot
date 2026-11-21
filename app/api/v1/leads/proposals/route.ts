/** GET /api/v1/leads/proposals — as próximas ações da IA, em lista. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import type { LeadCandidate } from "@/lib/leads/active-lead";
import { roteiaProximasAcoes, type EstadoDoContato } from "@/lib/leads/next-action";
import { createClient } from "@/lib/supabase/server";
import { requireAuth } from "@/lib/auth/server";
import { orgAtivaDaApi } from "@/lib/auth/require-role";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

/** Quantas decisões passadas a aba mostra. Histórico é contexto, não arquivo. */
const LIMITE_HISTORICO = 50;

export interface PropostaPendente {
  lead_id: string;
  lead_title: string;
  stage_name: string | null;
  contact_name: string | null;
  next_action: string;
  /** Identidade da proposta — vai no POST de decisão como trava otimista. */
  seq: number;
  proposed_at: string;
}

export interface DecisaoPassada {
  activity_id: string;
  lead_id: string;
  lead_title: string;
  decision: "approve" | "dismiss";
  next_action: string;
  decided_by: string | null;
  decided_at: string;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  void req;

  const user = await requireAuth();
  const ativa = await orgAtivaDaApi(user, requestId);
  if (!ativa.ok) return ativa.response;
  const activeOrg = ativa.org;
  if (!activeOrg) {
    return fail("forbidden", traduzir("no active organization", user.idioma), 403, { requestId });
  }
  const orgId = activeOrg.orgId;
  const supabase = await createClient();

  // ── PENDENTES ────────────────────────────────────────────────────────────
  const [{ data: estados, error: estadosErr }, { data: candidatos, error: candErr }] =
    await Promise.all([
      supabase
        .from("lead_state")
        .select("contact_id, next_action, next_action_seq, updated_at")
        .eq("organization_id", orgId)
        .not("next_action", "is", null),
      supabase
        .from("crm_leads")
        .select(
          "id, organization_id, pipeline_id, status, last_activity_at, created_at, contact_id",
        )
        .eq("organization_id", orgId)
        .eq("status", "open"),
    ]);
  if (estadosErr) return fail("internal", estadosErr.message, 500, { requestId });
  if (candErr) return fail("internal", candErr.message, 500, { requestId });

  const { porLead } = roteiaProximasAcoes(
    (estados ?? []) as EstadoDoContato[],
    (candidatos ?? []) as Array<LeadCandidate & { contact_id: string | null }>,
  );

  // As ambíguas NÃO entram nesta lista: elas já viram item na caixa de avisos,
  // e repetir aqui faria o mesmo caso pedir duas ações em dois lugares.
  const leadIds = [...porLead.keys()];
  const pendentes: PropostaPendente[] = [];

  if (leadIds.length > 0) {
    const { data: leads, error: leadsErr } = await supabase
      .from("crm_leads")
      .select("id, title, contact_id, crm_stages!crm_leads_stage_id_fkey(name), contacts(name, display_name)")
      .eq("organization_id", orgId)
      .in("id", leadIds);
    if (leadsErr) return fail("internal", leadsErr.message, 500, { requestId });

    for (const l of (leads ?? []) as unknown as Array<{
      id: string;
      title: string | null;
      crm_stages: { name: string | null } | null;
      contacts: { name: string | null; display_name: string | null } | null;
    }>) {
      const proposta = porLead.get(l.id);
      if (!proposta) continue;
      pendentes.push({
        lead_id: l.id,
        lead_title: l.title ?? traduzir("(untitled)", user.idioma),
        stage_name: l.crm_stages?.name ?? null,
        contact_name: nomeDoContato(l.contacts),
        next_action: proposta.label,
        seq: proposta.seq,
        proposed_at: proposta.proposed_at,
      });
    }
    // Mais antiga primeiro: a que está esperando há mais tempo é a que corre
    // mais risco de apodrecer, e é ela que tem de estar no topo.
    pendentes.sort((a, b) => a.proposed_at.localeCompare(b.proposed_at));
  }

  // O histórico é o que PROVA que recusar virou registro. Sem ele, a aba
  // mostraria só o que falta decidir e a recusa continuaria parecendo ausência …
  const { data: decididas, error: decErr } = await supabase
    .from("crm_lead_activities")
    .select("id, lead_id, type, payload, performed_at, performed_by_user_id, crm_leads(title)")
    .eq("organization_id", orgId)
    .in("type", ["next_action_approved", "next_action_dismissed"])
    .order("performed_at", { ascending: false })
    .limit(LIMITE_HISTORICO);
  if (decErr) return fail("internal", decErr.message, 500, { requestId });

  const linhas = (decididas ?? []) as unknown as Array<{
    id: string;
    lead_id: string | null;
    type: string;
    payload: { next_action?: string } | null;
    performed_at: string;
    performed_by_user_id: string | null;
    crm_leads: { title: string | null } | null;
  }>;

  // NOME DE QUEM DECIDIU vem do metadata do Auth — não existe tabela
  // `profiles` neste schema, e a rota de equipe (`/api/v1/team`) resolve pelo …
  const userIds = [
    ...new Set(linhas.map((d) => d.performed_by_user_id).filter((u): u is string => !!u)),
  ];
  const nomes = await nomesDosAtendentes(orgId, userIds);

  const historico: DecisaoPassada[] = linhas.map((d) => ({
    activity_id: d.id,
    lead_id: d.lead_id ?? "",
    lead_title: d.crm_leads?.title ?? traduzir("(deal removed)", user.idioma),
    decision: d.type === "next_action_approved" ? "approve" : "dismiss",
    next_action: d.payload?.next_action ?? "",
    decided_by: d.performed_by_user_id ? (nomes.get(d.performed_by_user_id) ?? null) : null,
    decided_at: d.performed_at,
  }));

  return ok({ pending: pendentes, history: historico }, { requestId });
}
