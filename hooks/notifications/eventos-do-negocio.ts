import type { EventoDeNegocio } from "./aviso-de-negocio";

function isEvent(v: unknown): v is EventoDeNegocio {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const event = v as Record<string, unknown>;
  const id = event.entity_id;
  const to = event.to_user_id;
  return (
    typeof event.organization_id === "string" &&
    typeof event.event_type === "string" &&
    typeof event.created_at === "string" &&
    (typeof id === "string" || id === null) &&
    (typeof to === "string" || to === null)
  );
}

export async function buscaEventosDoNegocio(leadId: string): Promise<EventoDeNegocio[]> {
  try {
    const r = await fetch(`/api/v1/leads/${encodeURIComponent(leadId)}/eventos`, {
      credentials: "include",
    });
    if (!r.ok) return [];
    const json = (await r.json()) as { data?: { eventos?: unknown } | null };
    const rows = json?.data?.eventos;
    if (!Array.isArray(rows)) return [];
    return rows.filter(isEvent);
  } catch {
    return [];
  }
}
