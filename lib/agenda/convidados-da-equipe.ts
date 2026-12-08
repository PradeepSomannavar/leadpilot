import { ehUuid } from "@/lib/inbox/rascunho-sugerido";

export const MAX_TEAM_GUESTS = 20;

export function normalizeTeamGuests(
  ids: readonly string[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of ids ?? []) {
    const id = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!ehUuid(id) || seen.has(id)) continue;
    seen.add(id);
    output.push(id);
    if (output.length >= MAX_TEAM_GUESTS) break;
  }
  return output;
}

export function splitTeamGuests(
  ids: readonly string[] | null | undefined,
  organizationMembers: ReadonlySet<string>,
): { aceitos: string[]; recusados: string[] } {
  const accepted: string[] = [];
  const refused: string[] = [];
  for (const id of normalizeTeamGuests(ids)) {
    if (organizationMembers.has(id)) accepted.push(id);
    else refused.push(id);
  }
  return { aceitos: accepted, recusados: refused };
}

export function teamToSave(
  previous: readonly string[] | null | undefined,
  chosen: readonly string[] | null | undefined,
  organizationPeople?: readonly string[],
): string[] | undefined {
  const before = normalizeTeamGuests(previous);
  const after = normalizeTeamGuests(chosen);
  if (before.length === after.length) {
    const set = new Set(before);
    if (after.every((id) => set.has(id))) return undefined;
  }
  if (!organizationPeople || organizationPeople.length === 0) return after;
  const present = new Set(organizationPeople);
  return after.filter((id) => present.has(id));
}

export function isOnCalendarOf(
  appointment: { responsavelId?: string | null; convidadosDaEquipe?: string[] },
  personId: string,
): boolean {
  return (
    appointment.responsavelId === personId ||
    (appointment.convidadosDaEquipe ?? []).includes(personId)
  );
}
