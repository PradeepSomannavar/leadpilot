/** Os chamados humanos — leitura compartilhada entre a tela e o agente. */
import type { SupabaseClient } from "@supabase/supabase-js";

export const ESTADOS_ABERTOS = ["awaiting_human", "awaiting_lead"] as const;
export const ESTADOS_FECHADOS = ["resolved", "escalated", "cancelled"] as const;

/** Quais conversas quem está lendo pode ver — parâmetro OBRIGATÓRIO, sem default. */
export type ConversasVisiveis = string[] | "todas";

/**
 * O recorte, com falha FECHADA: `"todas"` devolve `null` (não filtra), array
 * devolve o array, e qualquer outra coisa estoura.
 */
function recorte(visiveisPara: ConversasVisiveis): string[] | null {
  if (visiveisPara === "todas") return null;
  if (!Array.isArray(visiveisPara)) {
    throw new Error(
      "tickets: `visiveisPara` is required — declare `\"todas\"` (admin client by contract, like MCP) or the set of conversations RLS returned for the session.",
    );
  }
  return visiveisPara;
}

/** As conversas que ESTA sessão enxerga entre as dos casos da organização. */
export async function conversasVisiveisDosCasos(
  sessao: SupabaseClient,
  organizationId: string,
  opts: { caseId?: string } = {},
): Promise<string[]> {
  const base = sessao
    .from("agent_cases")
    .select("conversation_id")
    .eq("organization_id", organizationId);
  const { data: dosCasos, error: erroDosCasos } = await (opts.caseId
    ? base.eq("id", opts.caseId)
    : base);
  if (erroDosCasos) throw new Error(erroDosCasos.message);

  const candidatas = [
    ...new Set(
      ((dosCasos ?? []) as Array<{ conversation_id: string }>).map((l) => l.conversation_id),
    ),
  ];
  if (candidatas.length === 0) return [];

  const { data: visiveis, error: erroVisiveis } = await sessao
    .from("conversations")
    .select("id")
    .eq("organization_id", organizationId)
    .in("id", candidatas);
  if (erroVisiveis) throw new Error(erroVisiveis.message);

  return ((visiveis ?? []) as Array<{ id: string }>).map((c) => c.id);
}

export interface ChamadoDaLista {
  id: string;
  title: string;
  summary: string;
  blocker: string;
  status: string;
  /** Do que o caso trata — o corte por onde a fila se tria. */
  kind: string;
  opened_at: string;
  conversation_id: string;
  contact_name: string | null;
  contact_phone: string | null;
  /** Quantas perguntas a equipe já fez à IA dentro deste caso. */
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
  /** `metadata->>fora_da_fronteira`: "true" quando a resposta do cliente chegou fora do atendimento atual. */
  fora_da_fronteira: string | null;
  created_at: string;
}

export interface ChamadoDetalhado extends ChamadoDaLista {
  source: string;
  closed_at: string | null;
  events: EventoDoChamado[];
}

const COLUNAS_LISTA =
  "id, title, summary, blocker, status, kind, opened_at, conversation_id, " +
  "conversations:conversation_id(contacts:contact_id(name, phone_number))";

const COLUNAS_DETALHE =
  "id, title, summary, blocker, status, kind, source, opened_at, closed_at, conversation_id, " +
  "conversations:conversation_id(contacts:contact_id(name, phone_number))";

interface LinhaComContato {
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

function achatarContato(r: LinhaComContato): ChamadoDaLista {
  return {
    id: r.id,
    title: r.title,
    summary: r.summary,
    blocker: r.blocker,
    status: r.status,
    // `?? "outro"` e não `r.kind` cru: a coluna é `not null default 'outro'`,
    // mas uma linha lida por um caminho que ainda não a traga viraria …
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
  /** Quantos continuam abertos — independe do filtro pedido. */
  abertos: number;
}

export async function listarChamados(
  supabase: SupabaseClient,
  organizationId: string,
  opts: { estado: "abertos" | "fechados"; limite?: number; visiveisPara: ConversasVisiveis },
): Promise<ResultadoDaLista> {
  const estados = opts.estado === "abertos" ? ESTADOS_ABERTOS : ESTADOS_FECHADOS;
  const conversas = recorte(opts.visiveisPara);

  const filtrada = supabase
    .from("agent_cases")
    .select(COLUNAS_LISTA)
    .eq("organization_id", organizationId)
    .in("status", estados as unknown as string[]);
  const base = (conversas === null ? filtrada : filtrada.in("conversation_id", conversas)).order(
    "opened_at",
    { ascending: false },
  );

  const { data, error } = await (opts.limite === undefined ? base : base.limit(opts.limite));
  if (error) throw new Error(error.message);

  // O contador recebe o MESMO recorte: ele é o crachá da navegação, e dizer
  // "2 em aberto" sobre uma lista de um manda a pessoa procurar um caso que ela …
  const contagem = supabase
    .from("agent_cases")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .in("status", ESTADOS_ABERTOS as unknown as string[]);
  const { count } = await (conversas === null
    ? contagem
    : contagem.in("conversation_id", conversas));

  return {
    chamados: ((data ?? []) as unknown as LinhaComContato[]).map(achatarContato),
    abertos: count ?? 0,
  };
}

/**
 * null = não existe, é de outra organização, OU a conversa dele está fora do
 * recorte de quem pediu — os três pelo MESMO caminho, de propósito:
 */
export async function lerChamado(
  supabase: SupabaseClient,
  organizationId: string,
  caseId: string,
  opts: { visiveisPara: ConversasVisiveis },
): Promise<ChamadoDetalhado | null> {
  // `opts?` embora o tipo o exija: quem esquecer o argumento inteiro tem de
  // cair na mensagem de `recorte`, não num "cannot read properties of …
  const conversas = recorte(opts?.visiveisPara);

  const consulta = supabase
    .from("agent_cases")
    .select(COLUNAS_DETALHE)
    .eq("id", caseId)
    .eq("organization_id", organizationId);
  const { data: caseRow, error: caseErr } = await (conversas === null
    ? consulta
    : consulta.in("conversation_id", conversas)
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

  const linha = caseRow as unknown as LinhaComContato;
  return {
    ...achatarContato(linha),
    source: linha.source ?? "agent",
    closed_at: linha.closed_at ?? null,
    events: (events ?? []) as EventoDoChamado[],
  };
}
