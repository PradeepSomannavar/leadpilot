/**
 * GET /api/v1/ai/followups/enrollments/:id (any member) — the dossier of ONE
 * follow-up:
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  resumoDoNo,
  rotuloDaAresta,
  type EventoDeEnrollment,
  type NoDoDossie,
} from "@/lib/followup/eventos-legiveis";
import { carregaEtapasCitadas, nomesDasEtapas } from "@/lib/followup/etapas-citadas";
import { leituraDoPlano, type TimingPlan } from "@/lib/followup/plano-de-tempo";
import { flowGraphSchema } from "@/lib/followup/graph-schema";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Cap of events read. The engine writes ~1 per step and stops at `MAX_STEPS`
 * (80); reactivity and manual intervention add a few.
 */
const MAX_EVENTS = 500;

type RouteCtx = { params: Promise<{ id: string }> };

export interface DossieDoEnrollment {
  id: string;
  status: string;
  current_node_id: string;
  next_eval_at: string | null;
  claimed_until: string | null;
  /** The worker has this enrollment claimed RIGHT NOW. */
  motor_ocupado: boolean;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
  outcome: string | null;
  cancel_reason: string | null;
  last_error: string | null;
  attempts: number;
  max_attempts: number;
  steps_taken: number;
  contact: { id: string; name: string };
  flow: {
    pointer_id: string;
    name: string | null;
    version_id: string;
  };
  agent_name: string | null;
  no_atual: NoDoDossie | null;
  nos: NoDoDossie[];
  /** Exits of the current node — it's what the screen offers to "skip this step". */
  saidas: Array<{ edge_id: string; target_id: string; target_rotulo: string; quando: string }>;
  eventos: EventoDeEnrollment[];
  eventos_truncados: boolean;
  plano_de_tempo: TimingPlan | null;
  /** id → name of whoever intervened. "A team member" doesn't answer "who?". */
  autores: Record<string, string>;
}

function embedded<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

/** The names of whoever intervened, resolved once per person. */
async function resolveAuthors(
  orgId: string,
  events: Array<{ payload: unknown }>,
): Promise<Record<string, string>> {
  const ids = events
    .map((e) => (e.payload as { actor_user_id?: unknown } | null)?.actor_user_id)
    .filter((v): v is string => typeof v === "string" && v.length > 0);
  if (ids.length === 0) return {};

  const { nomesDosAtendentes: attendantNames } = await import("@/lib/users/nome-do-atendente");
  const names = await attendantNames(orgId, ids);
  const authors: Record<string, string> = {};
  for (const [id, name] of names) if (name && name.trim() !== "") authors[id] = name;
  return authors;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await requireRole("viewer", { requestId, resource: "followup_enrollments" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("followup_enrollments")
    .select(
      `id, status, contact_id, pointer_id, version_id, current_node_id, next_eval_at, claimed_until,
       started_at, completed_at, updated_at, outcome, cancel_reason, last_error, attempts, max_attempts,
       steps_taken, timing_plan,
       contacts:contact_id(id, name, display_name, phone_number),
       followup_flow_pointers:pointer_id(name),
       ai_agents:agent_id(name),
       followup_flow_versions:version_id(graph)`,
    )
    .eq("organization_id", org.orgId)
    .eq("id", id)
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!row) return fail("not_found", t("Follow-up not found."), 404, { requestId });

  const { data: events, error: evErr } = await supabase
    .from("followup_enrollment_events")
    .select("id, node_id, event_type, payload, created_at")
    .eq("organization_id", org.orgId)
    .eq("enrollment_id", id)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(MAX_EVENTS + 1);
  if (evErr) return fail("internal_error", evErr.message, 500, { requestId });

  const readEvents = events ?? [];
  const truncated = readEvents.length > MAX_EVENTS;

  const version = embedded(row.followup_flow_versions as { graph: unknown } | { graph: unknown }[] | null);
  const graph = version ? flowGraphSchema.safeParse(version.graph) : null;
  const nodes: NoDoDossie[] = graph?.success ? graph.data.nodes.map(resumoDoNo) : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // The SOURCE node comes along: in graph v2 the branch label lives on it, not on the
  // edge — without it the screen would offer "through branch b3f1" when choosing …
  const sourceNode = graph?.success
    ? graph.data.nodes.find((n) => n.id === row.current_node_id)
    : undefined;
  // The stage rule stores the id; the name comes from the database. A failure here doesn't bring down the
  // dossier — the sentence only describes the option, and falls back to "(not found)" without an id.
  const citedStages = await carregaEtapasCitadas(supabase, org.orgId, sourceNode ? [sourceNode] : []);
  const stageNames = citedStages.ok ? nomesDasEtapas(citedStages.etapas) : {};
  const exits = (graph?.success ? graph.data.edges : [])
    .filter((e) => e.source === row.current_node_id)
    .sort((a, b) => b.priority - a.priority)
    .map((e) => ({
      edge_id: e.id,
      target_id: e.target,
      target_rotulo: byId.get(e.target)?.rotulo ?? e.target,
      quando: rotuloDaAresta(e, sourceNode, stageNames),
    }));

  const contact = embedded(
    row.contacts as
      | { id: string; name: string | null; display_name: string | null; phone_number: string | null }
      | Array<{ id: string; name: string | null; display_name: string | null; phone_number: string | null }>
      | null,
  );
  const pointer = embedded(
    row.followup_flow_pointers as
      | { name: string }
      | { name: string }[]
      | null,
  );
  const agent = embedded(row.ai_agents as { name: string } | { name: string }[] | null);

  const dossier: DossieDoEnrollment = {
    id: row.id,
    status: row.status,
    current_node_id: row.current_node_id,
    next_eval_at: row.next_eval_at,
    claimed_until: row.claimed_until,
    motor_ocupado: row.claimed_until !== null && Date.parse(row.claimed_until) > Date.now(),
    started_at: row.started_at,
    completed_at: row.completed_at,
    updated_at: row.updated_at,
    outcome: row.outcome,
    cancel_reason: row.cancel_reason,
    last_error: row.last_error,
    attempts: row.attempts,
    max_attempts: row.max_attempts,
    steps_taken: row.steps_taken,
    contact: {
      id: row.contact_id,
      name: contact ? rotuloDoContato(contact) : "Contato removido",
    },
    flow: {
      pointer_id: row.pointer_id,
      name: pointer?.name ?? null,
      version_id: row.version_id,
    },
    agent_name: agent?.name ?? null,
    no_atual: byId.get(row.current_node_id) ?? null,
    nos: nodes,
    saidas: exits,
    eventos: readEvents.slice(0, MAX_EVENTS) as EventoDeEnrollment[],
    eventos_truncados: truncated,
    plano_de_tempo: leituraDoPlano(row.timing_plan),
    autores: await resolveAuthors(org.orgId, readEvents),
  };

  return ok(dossier, { requestId });
}
