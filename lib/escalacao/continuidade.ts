
import type { SupabaseClient } from "@supabase/supabase-js";

import { textoLegivelDeMencao } from "@/lib/notifications/mentions";


export interface DecisaoHumana {
  chamadoId: string;
  chamadoTitulo: string;

  acao: string;

  texto: string;
  quando: string;
}

export interface NotaInterna {
  autor: string | null;
  texto: string;
  quando: string;
}

export interface ChamadoResumido {
  id: string;
  titulo: string;
  estado: string;
  abertoEm: string;
  fechadoEm: string | null;
}

export interface ContinuidadeHumana {

  houveAtendimentoHumano: boolean;
  decisoes: DecisaoHumana[];
  notas: NotaInterna[];
  chamados: ChamadoResumido[];

  pendenciaComOCliente: string | null;

  resumo: string;
}


const LIMIT_BY_SURFACE = 10;

const ACTION_READABLE: Record<string, string> = {
  resolved: "resolveu",
  need_lead_info: "asked the customer for information",
  escalate: "escalated to another person",
};

export const CONTINUIDADE_VAZIA: ContinuidadeHumana = {
  houveAtendimentoHumano: false,
  decisoes: [],
  notas: [],
  chamados: [],
  pendenciaComOCliente: null,
  resumo: "",
};

interface CaseRow {
  id: string;
  title: string;
  status: string;
  opened_at: string;
  closed_at: string | null;
}

interface CaseEventRow {
  case_id: string;
  human_action: string | null;
  body: string | null;
  created_at: string;
}

interface NoteRow {
  body: string;
  created_by_name: string | null;
  created_at: string;
}


export async function lerContinuidadeHumana(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<ContinuidadeHumana> {
  const { data: casesData } = await supabase
    .from("agent_cases")
    .select("id, title, status, opened_at, closed_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .order("opened_at", { ascending: false })
    .limit(LIMIT_BY_SURFACE);
  const cases = (casesData ?? []) as CaseRow[];
  const titleByTicket = new Map(cases.map((c) => [c.id, c.title] as const));

  let events: CaseEventRow[] = [];
  if (cases.length > 0) {
    const { data: eventsData } = await supabase
      .from("agent_case_events")
      .select("case_id, human_action, body, created_at")
      .eq("organization_id", organizationId)
      .in(
        "case_id",
        cases.map((c) => c.id),
      )
      .eq("kind", "human_replied")
      .order("created_at", { ascending: true });
    events = ((eventsData ?? []) as CaseEventRow[]).slice(-LIMIT_BY_SURFACE);
  }

  const { data: notesData } = await supabase
    .from("conversation_notes")
    .select("body, created_by_name, created_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(LIMIT_BY_SURFACE);
  const notes = ((notesData ?? []) as NoteRow[])
    .map((n) => ({ autor: n.created_by_name, texto: textoLegivelDeMencao(n.body), quando: n.created_at }))
    .reverse();

  const decisions: DecisaoHumana[] = events.map((e) => ({
    chamadoId: e.case_id,
    chamadoTitulo: titleByTicket.get(e.case_id) ?? "chamado",
    acao: e.human_action ?? "respondeu",
    texto: (e.body ?? "").trim(),
    quando: e.created_at,
  }));

  const tickets: ChamadoResumido[] = cases.map((c) => ({
    id: c.id,
    titulo: c.title,
    estado: c.status,
    abertoEm: c.opened_at,
    fechadoEm: c.closed_at,
  }));



  const lastRequest = [...decisions].reverse().find((d) => d.acao === "need_lead_info");
  const pendingItemWithOCustomer =
    lastRequest && lastRequest.texto !== "" ? lastRequest.texto : null;

  const hadCustomerServiceHuman = decisions.length > 0 || notes.length > 0;

  return {
    houveAtendimentoHumano: hadCustomerServiceHuman,
    decisoes: decisions,
    notas: notes,
    chamados: tickets,
    pendenciaComOCliente: pendingItemWithOCustomer,
    resumo: hadCustomerServiceHuman
      ? montarResumo({ decisoes: decisions, notas: notes, pendenciaComOCliente: pendingItemWithOCustomer })
      : "",
  };
}


export function montarResumo(input: {
  decisoes: DecisaoHumana[];
  notas: NotaInterna[];
  pendenciaComOCliente: string | null;
}): string {
  const rows: string[] = [
    "A person from the team took over this conversation and handed it back to you.",
    "What they did, which the customer already considers agreed:",
  ];

  for (const d of input.decisoes) {
    const action = ACTION_READABLE[d.acao] ?? d.acao;
    const text = d.texto === "" ? "no text recorded" : d.texto;
    rows.push(`- No chamado "${d.chamadoTitulo}", ${action}: ${text}`);
  }

  for (const n of input.notas) {
    const author = n.autor ?? "a equipe";
    rows.push(`- ${author} anotou internamente: ${n.texto}`);
  }

  if (input.pendenciaComOCliente !== null) {
    rows.push(`Left pending with the customer: ${input.pendenciaComOCliente}`);
  }

  rows.push(
    "Resume from here: don't ask again for what was already agreed or contradict the person's decision.",
  );
  return rows.join("\n");
}
