import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { lerContatosComInscricaoViva } from "@/lib/followup/inscricao-viva";




export const STATUS_MARCADOS = ["pending", "confirmed"] as const;


export const LIMITE_DE_HORARIOS = 50;


export type HorarioMarcado = { starts_at: string; tipo: string | null };

export type FatosDoContato = {

  agora: string;

  inscricao_viva: boolean | null;

  horarios: HorarioMarcado[] | null;
};

type CalendarRow = {
  starts_at: string;
  calendar_event_types?: { name?: string | null } | Array<{ name?: string | null }> | null;
};


function nameOfType(row: CalendarRow): string | null {
  const embedded = Array.isArray(row.calendar_event_types)
    ? row.calendar_event_types[0]
    : row.calendar_event_types;
  const name = embedded?.name;
  return typeof name === "string" && name.trim() !== "" ? name : null;
}


export async function carregarFatosDoContato(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  options: { agora?: Date } = {},
): Promise<FatosDoContato> {
  const now = (options.agora ?? new Date()).toISOString();

  const [enrollment, hours] = await Promise.all([
    lerContatosComInscricaoViva(admin, organizationId, [contactId]).then(
      (live) => live.has(contactId),
      (errorLocal: unknown) => {
        logger.warn("[automation.fatos] não foi possível ler a inscrição viva do contato", {
          organization_id: organizationId,
          contact_id: contactId,
          error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
        });
        return null;
      },
    ),
    readFutureTimes(admin, organizationId, contactId, now).catch((errorLocal: unknown) => {
      logger.warn("[automation.fatos] não foi possível ler a agenda do contato", {
        organization_id: organizationId,
        contact_id: contactId,
        error: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
      });
      return null;
    }),
  ]);

  return { agora: now, inscricao_viva: enrollment, horarios: hours };
}


async function readFutureTimes(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string,
  now: string,
): Promise<HorarioMarcado[]> {
  const { data, error } = await admin
    .from("calendar_appointments")
    .select("starts_at, calendar_event_types(name)")
    .eq("organization_id", organizationId)
    .eq("contact_id", contactId)
    .in("status", [...STATUS_MARCADOS])
    .gte("starts_at", now)
    .order("starts_at", { ascending: true })
    .limit(LIMITE_DE_HORARIOS);
  if (error) throw new Error(error.message);
  return ((data ?? []) as CalendarRow[])
    .filter((row) => typeof row.starts_at === "string")
    .map((row) => ({ starts_at: row.starts_at, tipo: nameOfType(row) }));
}
