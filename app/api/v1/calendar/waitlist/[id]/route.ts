/** WAITLIST — the person's response to the offer, recorded by the team. */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import { updateAppointmentHandler } from "@/app/api/v1/calendar/appointments/_handler";
import { acceptWaitlistOffer, declineWaitlistOffer } from "@/lib/calendar/waitlist-offer";
import { supabasePort } from "@/lib/calendar/waitlist-offer-supabase";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({ acao: z.enum(["aceitar", "recusar", "sair"]) });

const FRASE_DA_RECUSA: Record<string, string> = {
  sem_oferta: "This person has no open offer.",
  oferta_vencida: "The offer's deadline has already passed.",
  contato_indisponivel: "This contact asked to opt out or was anonymized.",
  vaga_perdida: "This slot is no longer available.",
};

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "calendar_waitlist" });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "lista_de_espera"))) return fail("not_found", "Not found.", 404, { requestId });

  const { id } = await context.params;
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!z.uuid().safeParse(id).success || !body.success) {
    return fail("validation_failed", "Invalid request.", 422, { requestId });
  }

  const organizationId = authz.org.orgId;
  const porta = supabasePort(admin);
  const entrada = { organizationId, esperaId: id, agora: new Date() };
  const { acao: action } = body.data;

  try {
    if (action === "aceitar") {
      const supabase = await createClient();
      const result = await acceptWaitlistOffer(porta, entrada, async (appointmentId) => {
        try {
          await updateAppointmentHandler(
            supabase,
            { organization_id: organizationId, actor: { type: "user", id: authz.user.id, role: authz.org.role }, requestId },
            { id: appointmentId, status: "confirmed" },
          );
          return true;
        } catch (operationError) {
          // Appointment canceled or changed during the race: the slot was lost.
          if (operationError instanceof ApiError && (operationError.status === 409 || operationError.status === 422)) return false;
          throw operationError;
        }
      });
      if (!result.aceito) {
        return fail("conflict", FRASE_DA_RECUSA[result.motivo] ?? "Offer unavailable.", 409, { requestId });
      }
    } else if (action === "recusar") {
      await declineWaitlistOffer(porta, { ...entrada, definitivo: false });
    } else {
      await declineWaitlistOffer(porta, { ...entrada, definitivo: true });
    }
  } catch (operationError) {
    if (operationError instanceof ApiError) return fail(operationError.code, operationError.message, operationError.status, { requestId });
    throw operationError;
  }

  void audit({
    action: "agenda.lista_de_espera_respondida",
    organizationId,
    actorUserId: authz.user.id,
    requestId,
    resourceType: "calendar_waitlist",
    resourceId: id,
    metadata: { acao: action },
  });
  return ok({ id, acao: action }, { requestId });
}
