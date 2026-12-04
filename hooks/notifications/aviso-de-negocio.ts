
export interface EstadoVisto {
  owner_user_id: string | null;
  status: string | null;
}

export type AvisoDeNegocio = "lead_assigned" | "lead_won" | "lead_lost";

export interface EventoDeNegocio {
  organization_id: string;
  event_type: string;
  entity_id: string | null;
  created_at: string;
  to_user_id: string | null;
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function estadoDoAntigo(old: Record<string, unknown> | null): EstadoVisto | null {
  if (!old) return null;
  if (!("owner_user_id" in old) && !("status" in old)) return null;
  return { owner_user_id: text(old.owner_user_id), status: text(old.status) };
}

export function estadoDoNovo(newValue: Record<string, unknown>): EstadoVisto {
  return { owner_user_id: text(newValue.owner_user_id), status: text(newValue.status) };
}

export function avisosDoNegocio(
  previous: EstadoVisto | null,
  newValue: EstadoVisto,
  userId: string,
): AvisoDeNegocio[] {
  if (!previous) return [];
  if (!newValue.owner_user_id || newValue.owner_user_id !== userId) return [];

  const notices: AvisoDeNegocio[] = [];
  if (newValue.owner_user_id !== previous.owner_user_id) notices.push("lead_assigned");
  if (newValue.status === "won" && previous.status !== "won") notices.push("lead_won");
  if (newValue.status === "lost" && previous.status !== "lost") notices.push("lead_lost");
  return notices;
}

export function carimboDaTransacao(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(value);
  if (!parts) return null;
  const fraction = (parts[3] ?? "").padEnd(6, "0");
  const timezone = parts[4]!.replace(/^([+-]\d{2})$/, "$1:00");
  const ms = Date.parse(`${parts[1]}T${parts[2]}.${fraction.slice(0, 3)}${timezone}`);
  if (!Number.isFinite(ms)) return null;
  return (BigInt(ms) * 1000n + BigInt(fraction.slice(3))).toString();
}

export function avisosDoBanco(entry: {
  organizationId: string;
  leadId: string;
  carimboDoUpdate: string;
  eventos: EventoDeNegocio[];
  novo: EstadoVisto;
  userId: string;
}): AvisoDeNegocio[] {
  const { organizationId, leadId, carimboDoUpdate: updateTimestamp, eventos: events, novo: newValue, userId } = entry;
  if (!newValue.owner_user_id || newValue.owner_user_id !== userId) return [];
  if (!/^-?\d+$/.test(updateTimestamp)) return [];

  const fromTransaction = events.filter((event) => {
    if (event.organization_id !== organizationId) return false;
    if (event.entity_id !== leadId) return false;
    const when = carimboDaTransacao(event.created_at);
    return when !== null && when === updateTimestamp;
  });

  const notices: AvisoDeNegocio[] = [];
  if (fromTransaction.some((event) => event.event_type === "lead.assigned" && event.to_user_id === userId)) {
    notices.push("lead_assigned");
  }
  if (newValue.status === "won" && fromTransaction.some((event) => event.event_type === "lead.won")) {
    notices.push("lead_won");
  }
  if (newValue.status === "lost" && fromTransaction.some((event) => event.event_type === "lead.lost")) {
    notices.push("lead_lost");
  }
  return notices;
}
