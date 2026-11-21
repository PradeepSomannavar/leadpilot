/** A REGRA QUE DECIDE O AVISO DE NEGÓCIO (lead assumido / ganho / perdido). */

/** O que o cliente precisa lembrar de um negócio para saber se algo mudou. */
export interface EstadoVisto {
  owner_user_id: string | null;
  status: string | null;
}

export type AvisoDeNegocio = "lead_assigned" | "lead_won" | "lead_lost";

/**
 * Uma linha do `event_log` reduzida ao que a decisão usa — o que devolve
 * `GET /api/v1/leads/[id]/eventos`.
 */
export interface EventoDeNegocio {
  organization_id: string;
  event_type: string;
  entity_id: string | null;
  created_at: string;
  /** `payload.to_user_id` — só `lead.assigned` traz; nulo = dono agente. */
  to_user_id: string | null;
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** O `old` do evento como histórico — ou `null` quando ele não é um histórico. */
export function estadoDoAntigo(antigo: Record<string, unknown> | null): EstadoVisto | null {
  if (!antigo) return null;
  if (!("owner_user_id" in antigo) && !("status" in antigo)) return null;
  return { owner_user_id: texto(antigo.owner_user_id), status: texto(antigo.status) };
}

/** O estado que o evento atual passa a ser o histórico do negócio. */
export function estadoDoNovo(novo: Record<string, unknown>): EstadoVisto {
  return { owner_user_id: texto(novo.owner_user_id), status: texto(novo.status) };
}

/** Quais avisos este UPDATE merece — a função que decide a notificação. */
export function avisosDoNegocio(
  anterior: EstadoVisto | null,
  novo: EstadoVisto,
  userId: string,
): AvisoDeNegocio[] {
  // Sem histórico não há como dizer que mudou: registra e fica quieto.
  if (!anterior) return [];
  if (!novo.owner_user_id || novo.owner_user_id !== userId) return [];

  const avisos: AvisoDeNegocio[] = [];
  if (novo.owner_user_id !== anterior.owner_user_id) avisos.push("lead_assigned");
  if (novo.status === "won" && anterior.status !== "won") avisos.push("lead_won");
  if (novo.status === "lost" && anterior.status !== "lost") avisos.push("lead_lost");
  return avisos;
}

/**
 * O instante da transação em microssegundos (string) — a CHAVE do casamento
 * entre o UPDATE do Realtime e o evento do `event_log`.
 */
export function carimboDaTransacao(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  // timestamptz chega como string nos dois transportes. Date.parse sozinho
  // descarta os três últimos dígitos do Postgres e confundiria transações.
  const partes = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(valor);
  if (!partes) return null;
  const fracao = (partes[3] ?? "").padEnd(6, "0");
  const fuso = partes[4]!.replace(/^([+-]\d{2})$/, "$1:00");
  const ms = Date.parse(`${partes[1]}T${partes[2]}.${fracao.slice(0, 3)}${fuso}`);
  if (!Number.isFinite(ms)) return null;
  return (BigInt(ms) * 1000n + BigInt(fracao.slice(3))).toString();
}

/**
 * Quais avisos o BANCO atesta para este UPDATE — o caminho de quem a sessão
 * nunca viu o negócio (issue #3224).
 */
export function avisosDoBanco(entrada: {
  /** A organização ATIVA da sessão — evento de outra org nunca passa. */
  organizationId: string;
  leadId: string;
  /** `updated_at` do `new`, já normalizado por `carimboDaTransacao`. */
  carimboDoUpdate: string;
  eventos: EventoDeNegocio[];
  novo: EstadoVisto;
  userId: string;
}): AvisoDeNegocio[] {
  const { organizationId, leadId, carimboDoUpdate, eventos, novo, userId } = entrada;
  if (!novo.owner_user_id || novo.owner_user_id !== userId) return [];
  if (!/^-?\d+$/.test(carimboDoUpdate)) return [];

  const daTransacao = eventos.filter((evento) => {
    if (evento.organization_id !== organizationId) return false;
    if (evento.entity_id !== leadId) return false;
    const quando = carimboDaTransacao(evento.created_at);
    return quando !== null && quando === carimboDoUpdate;
  });

  const avisos: AvisoDeNegocio[] = [];
  if (daTransacao.some((evento) => evento.event_type === "lead.assigned" && evento.to_user_id === userId)) {
    avisos.push("lead_assigned");
  }
  if (novo.status === "won" && daTransacao.some((evento) => evento.event_type === "lead.won")) {
    avisos.push("lead_won");
  }
  if (novo.status === "lost" && daTransacao.some((evento) => evento.event_type === "lead.lost")) {
    avisos.push("lead_lost");
  }
  return avisos;
}
