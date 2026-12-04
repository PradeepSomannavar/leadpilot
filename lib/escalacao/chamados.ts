
import type { SupabaseClient } from "@supabase/supabase-js";

export const ESTADOS_ABERTOS = ["awaiting_human", "awaiting_lead"] as const;
export const ESTADOS_FECHADOS = ["resolved", "escalated", "cancelled"] as const;


export type ConversasVisiveis = string[] | "todas";


function slice(visibleFor: ConversasVisiveis): string[] | null {
  if (visibleFor === "todas") return null;
  if (!Array.isArray(visibleFor)) {
    throw new Error(
      "tickets: `visiveisPara` is required — declare `\"todas\"` (admin client by contract, like MCP) or the set of conversations RLS returned for the session.",
    );
  }
  return visibleFor;
}


export async function conversasVisiveisDosCasos(
  session: SupabaseClient,
  organizationId: string,
  opts: { caseId?: string } = {},
): Promise<string[]> {
  const base = session
    .from("agent_cases")
    .select("conversation_id")
    .eq("organization_id", organizationId);
  const { data: ofCases, error: errorOfCases } = await (opts.caseId
    ? base.eq("id", opts.caseId)
    : base);
  if (errorOfCases) throw new Error(errorOfCases.message);

  const candidates = [
    ...new Set(
      ((ofCases ?? []) as Array<{ conversation_id: string }>).map((l) => l.conversation_id),
    ),
  ];
  if (candidates.length === 0) return [];

  const { data: visible, error: errorVisible } = await session
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .in("id", candidates);
  if (errorVisible) throw new Error(errorVisible.message);

  return ((visible ?? []) as Array<{ id: string }>).map((c) => c.id);
}

export interface ChamadoDaLista {
  id: string;
  title: string;
  summary: string;
  blocker: string;
  status: string;

  kind: string;
  opened_at: string;
  conversation_id: string;
  contact_name: string | null;
  contact_phone: string | null;

  perguntas_no_chat?: number;
}

export interface EventoDoChamado {
  id: string;
  kind: string;
  actor_kind: string;
  actor_user_id: string | null;
  human_action: string | null;
  body: string | null;
  source: string | null;

  fora_da_fronteira: string | null;
  created_at: string;
}

export interface ChamadoDetalhado extends ChamadoDaLista {
  source: string;
  closed_at: string | null;
  events: EventoDoChamado[];
}

const COLUMNS_LIST =
  "id, title, summary, blocker, status, kind, opened_at, conversation_id, " +
  "conversations:conversation_id(contacts:contact_id(name, phone_number))";

const COLUMNS_DETAIL =
  "id, title, summary, blocker, status, kind, source, opened_at, closed_at, conversation_id, " +
  "conversations:conversation_id(contacts:contact_id(name, phone_number))";

interface RowWithContact {
  id: string;
  title: string;
  summary: string;
  blocker: string;
  status: string;
  kind: string | null;
  opened_at: string;
  conversation_id: string;
  source?: string;
  closed_at?: string | null;
  conversations: { contacts: { name: string | null; phone_number: string | null } | null } | null;
}

function flattenContact(r: RowWithContact): ChamadoDaLista {
  return {
    id: r.id,
    title: r.title,
    summary: r.summary,
    blocker: r.blocker,
    status: r.status,


    kind: r.kind ?? "outro",
    opened_at: r.opened_at,
    conversation_id: r.conversation_id,
    contact_name: r.conversations?.contacts?.name ?? null,
    contact_phone: r.conversations?.contacts?.phone_number ?? null,
    perguntas_no_chat: 0,
  };
}

export interface ResultadoDaLista {
  chamados: ChamadoDaLista[];

  abertos: number;
}

export async function listarChamados(
  supabase: SupabaseClient,
  organizationId: string,
  opts: { estado: "abertos" | "fechados"; limite?: number; visiveisPara: ConversasVisiveis },
): Promise<ResultadoDaLista> {
  const states = opts.estado === "abertos" ? ESTADOS_ABERTOS : ESTADOS_FECHADOS;
  const conversationsLocal = slice(opts.visiveisPara);

  const filtered = supabase
    .from("agent_cases")
    .select(COLUMNS_LIST)
    .eq("organization_id", organizationId)
    .in("status", states as unknown as string[]);
  const base = (conversationsLocal === null ? filtered : filtered.in("conversation_id", conversationsLocal)).order(
    "opened_at",
    { ascending: false },
  );

  const { data, error } = await (opts.limite === undefined ? base : base.limit(opts.limite));
  if (error) throw new Error(error.message);



  const countLocal = supabase
    .from("agent_cases")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("status", ESTADOS_ABERTOS as unknown as string[]);
  const { count } = await (conversationsLocal === null
    ? countLocal
    : countLocal.in("conversation_id", conversationsLocal));

  return {
    chamados: ((data ?? []) as unknown as RowWithContact[]).map(flattenContact),
    abertos: count ?? 0,
  };
}


export async function lerChamado(
  supabase: SupabaseClient,
  organizationId: string,
  caseId: string,
  opts: { visiveisPara: ConversasVisiveis },
): Promise<ChamadoDetalhado | null> {


  const conversationsLocal2 = slice(opts?.visiveisPara);

  const query = supabase
    .from("agent_cases")
    .select(COLUMNS_DETAIL)
    .eq("id", caseId)
    .eq("organization_id", organizationId);
  const { data: caseRow, error: caseErr } = await (conversationsLocal2 === null
    ? query
    : query.in("conversation_id", conversationsLocal2)
  ).maybeSingle();
  if (caseErr) throw new Error(caseErr.message);
  if (!caseRow) return null;

  const { data: events, error: eventsErr } = await supabase
    .from("agent_case_events")
    .select("id, kind, actor_kind, actor_user_id, human_action, body, source:metadata->>source, fora_da_fronteira:metadata->>fora_da_fronteira, created_at")
    .eq("organization_id", organizationId)
    .eq("case_id", caseId)
    .order("created_at", { ascending: true });
  if (eventsErr) throw new Error(eventsErr.message);

  const row = caseRow as unknown as RowWithContact;
  return {
    ...flattenContact(row),
    source: row.source ?? "agent",
    closed_at: row.closed_at ?? null,
    events: (events ?? []) as EventoDoChamado[],
  };
}
