/** OS COMPROMISSOS JÁ MARCADOS DESTE CONTATO, NO RITUAL DE ABERTURA (issue #512). */
import type { Queryable } from "../queue/queue";
import { isoLocalComOffset, rotuloLocal } from "@/lib/tempo/agora";
import { FUSO_PADRAO, fusoValido } from "@/lib/tempo/fusos";
import { rotuloDoLocal } from "@/lib/agenda/locais";

export interface CompromissoDoContato {
  id: string;
  title: string | null;
  starts_at: string | Date;
  ends_at: string | Date | null;
  time_zone?: string;
  status: string;
  meeting_state?: string;
  meeting_url?: string | null;
  location_kind?: string | null;
  location_details?: string | null;
}

/** Quantos compromissos futuros cabem no bloco antes de ele passar a truncar. */
export const MAXIMO_DE_COMPROMISSOS_NO_BLOCO = 5;

/** Os compromissos ATIVOS e FUTUROS deste contato. */
export async function compromissosDoContato(
  db: Queryable,
  organizationId: string,
  contactId: string,
  agora: Date,
): Promise<CompromissoDoContato[]> {
  const { rows } = await db.query<CompromissoDoContato>(
    `select id, title, starts_at, ends_at, time_zone, status, meeting_state, meeting_url,
            location_kind, location_details
       from calendar_appointments
      where organization_id = $1
        and contact_id = $2
        and status <> 'cancelled'
        and ends_at >= $3
      order by starts_at
      limit $4`,
    [organizationId, contactId, agora.toISOString(), MAXIMO_DE_COMPROMISSOS_NO_BLOCO + 1],
  );
  return rows;
}

/**
 * O bloco em texto. Vazio quando não há nada — um bloco dizendo "nenhum" custaria
 * tokens em toda conversa para informar ausência que o modelo não precisa saber.
 */
export function renderCompromissos(linhas: readonly CompromissoDoContato[]): string {
  if (linhas.length === 0) return "";

  const cabem = linhas.slice(0, MAXIMO_DE_COMPROMISSOS_NO_BLOCO);
  const truncou = linhas.length > MAXIMO_DE_COMPROMISSOS_NO_BLOCO;

  const itens = cabem.map((c) => {
    const titulo = (c.title ?? "").trim() || "compromisso";
    const fuso = c.time_zone && fusoValido(c.time_zone) ? c.time_zone : FUSO_PADRAO;
    const inicio = new Date(c.starts_at);
    const fim = c.ends_at ? ` até ${isoLocalComOffset(new Date(c.ends_at), fuso)}` : "";
    // O revisor confere o local: sem ele aqui, o agente teria de adivinhar o que será cobrado.
    const local = rotuloDoLocal(c.location_kind, c.location_details);
    // O driver pg devolve Date; interpolá-la mostrava a hora do PROCESSO (UTC).
    return `- ${rotuloLocal(inicio, fuso)} (${fuso}; início: ${isoLocalComOffset(inicio, fuso)})${fim} — ${titulo} (${c.status})${local ? ` — ${local}` : ""}${c.meeting_state === "ready" && c.meeting_url ? ` — meeting link: ${c.meeting_url}` : c.meeting_state === "pending" ? " — link still being created" : c.meeting_state === "failed" ? " — link unavailable; the team needs to check" : ""}`;
  });

  // Truncar em silêncio faria o modelo afirmar que o cliente só tem estes — a
  // mesma classe de erro que a busca do catálogo cometia (#480).
  if (truncou) {
    itens.push(
      `- (there are more appointments besides these ${MAXIMO_DE_COMPROMISSOS_NO_BLOCO}. DON'T say this is the complete list — check with crm_list_appointments if you need to.)`,
    );
  }
  return itens.join("\n");
}

export async function buildCompromissosBlock(
  db: Queryable,
  organizationId: string,
  contactId: string,
  agora: Date,
): Promise<string> {
  return renderCompromissos(await compromissosDoContato(db, organizationId, contactId, agora));
}
