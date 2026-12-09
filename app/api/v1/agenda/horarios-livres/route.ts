/** GET /api/v1/agenda/horarios-livres — times that can be offered. */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import {
  organizationAvailableSlots,
  MAX_DAYS,
  type AvailabilityRejectionCode,
} from "@/lib/calendar/consulta";
import { MAX_DURATION_MIN, MIN_DURATION_MIN } from "@/lib/calendar/duracao-escolhida";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { translate as translateText } from "@/lib/i18n/dicionario";

const querySchema = z.object({
  event_type_id: z.string().uuid(),
  owner_user_id: z.string().uuid().optional(),
  de: z.string().datetime({ offset: true }),
  ate: z.string().datetime({ offset: true }),
  /** The duration selected for this appointment, in minutes (issue #3709). */
  duracao_minutos: z.coerce
    .number()
    .int()
    .min(MIN_DURATION_MIN)
    .max(MAX_DURATION_MIN)
    .optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("viewer", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const translate = (text: string) => translateText(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    event_type_id: url.searchParams.get("event_type_id") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
    duracao_minutos: url.searchParams.get("duracao_minutos") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", translate("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const de = new Date(parsed.data.de);
  const endDate = new Date(parsed.data.ate);
  if (endDate.getTime() <= de.getTime()) {
    return fail("validation_failed", translate("The end of the period must be after the start."), 422, {
      requestId,
    });
  }
  if (endDate.getTime() - de.getTime() > MAX_DAYS * 86_400_000) {
    return fail("validation_failed", translate(`The period can't be longer than ${MAX_DAYS} days.`), 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // The core logic lives in `lib/calendar/consulta.ts` because MCP tools need the
  // SAME calculation without a request or cookie.
  const availabilityResult = await organizationAvailableSlots(supabase, activeOrg.orgId, {
    eventTypeId: parsed.data.event_type_id,
    eventTypeSlug: null,
    ownerUserId: parsed.data.owner_user_id ?? null,
    de,
    ate: endDate,
    agora: new Date(),
    // The duration selected on screen; absent = the service's duration. The
    // engine uses it to require enough free time in each slot (issue #3709).
    duracaoMin: parsed.data.duracao_minutos ?? null,
  });

  if (!availabilityResult.ok) {
    // This route is consumed by the OPERATOR SCREEN, so include the reason
    // with the field name.
    const status: Record<AvailabilityRejectionCode, { codigo: string; http: number }> = {
      tipo_desconhecido: { codigo: "not_found", http: 404 },
      tipo_desativado: { codigo: "validation_failed", http: 422 },
      sem_responsavel: { codigo: "validation_failed", http: 422 },
      jornada_mal_configurada: { codigo: "validation_failed", http: 422 },
      erro_interno: { codigo: "internal_error", http: 500 },
    };
    const { codigo, http } = status[availabilityResult.codigo];
    return fail(codigo, translate(availabilityResult.motivoParaOperador), http, { requestId });
  }

  return ok(
    {
      slots: availabilityResult.slots.map((s) => ({
        inicio: s.inicio.toISOString(),
        fim: s.fim.toISOString(),
      })),
      fuso_da_regra: availabilityResult.fusoDaRegra,
      // "I haven't published my hours" and "I have no availability" both look
      // like the same empty list unless the screen can distinguish them (DECISION 1.1).
      publicou_horarios: availabilityResult.publicouHorarios,
      // No one selected this timezone: it came from the default. The screen
      // needs to ask the person to confirm it, because the AI offers times in it.
      fuso_suposto: availabilityResult.fusoSuposto,
      // Fail closed for actions, but expose the information: the time stays
      // blocked, and the screen can show when the connected calendar stopped updating.
      fontes_defasadas: availabilityResult.fontesDefasadas,
      google_cobertura_parcial: availabilityResult.googleCoberturaParcial,
      // Unlike `fontes_defasadas`: there, the connection previously returned
      // events and then stopped updating;
      agenda_externa_nunca_lida: availabilityResult.agendaExternaNuncaLida,
      ...(availabilityResult.servico ? { servico: availabilityResult.servico } : {}),
    },
    { requestId },
  );
}
