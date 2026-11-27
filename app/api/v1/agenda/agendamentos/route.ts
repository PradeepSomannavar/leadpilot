import { requireSupportWrite } from "@/lib/impersonate/support";
/** `/api/v1/agenda/agendamentos` — the route, THIN. */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import { listaAgendamentos, type AgendamentoListado } from "@/lib/agenda/consulta";
import { MAXIMO_DE_CONVIDADOS_DA_EQUIPE } from "@/lib/agenda/convidados-da-equipe";
import { DURACAO_MAXIMA_MIN, DURACAO_MINIMA_MIN } from "@/lib/agenda/duracao-escolhida";
import { donosDaAgenda } from "@/lib/agenda/donos-da-agenda";
import { lerOcupacaoExterna } from "@/lib/agenda/ocupacao-externa";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import type { Actor } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { chaveDaRequisicao } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
  marcarAgendamentoHandler,
} from "./_handler";

/** What THIS ROUTE returns — the list's contract plus the ORIGIN. */
type AppointmentInResponse = AgendamentoListado & { origem?: "google_sync" };

const listSchema = z.object({
  collective_only: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  contact_id: z.string().uuid().optional(),
  lead_id: z.string().uuid().optional(),
  owner_user_id: z.string().uuid().optional(),
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  de: z.string().datetime({ offset: true }).optional(),
  ate: z.string().datetime({ offset: true }).optional(),
  situacao: z.enum(["pending", "confirmed", "cancelled", "completed", "no_show"]).optional(),
  limite: z.coerce.number().int().min(1).max(500).optional(),
});

/** The guest's e-mail — optional, and the EMPTY string is meaningful. */
const guestEmailSchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.union([z.literal(""), z.string().email().max(320)]),
);

/** THE TITLE — and EMPTY is a refusal, not "fall back to the type's name". */
const appointmentTitleSchema = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z
    .string()
    .min(1, { message: "The appointment title can't be empty." })
    .max(200, { message: "The appointment title fits up to 200 characters." }),
);

/** THE TEAM GUESTS (#4006) — ids of members of this organization. */
const teamGuestsSchema = z
  .array(z.string().uuid())
  .max(MAXIMO_DE_CONVIDADOS_DA_EQUIPE)
  .optional();

const bookSchema = z.object({
  event_type_id: z.string().uuid(),
  starts_at: z.string().datetime({ offset: true }),
  owner_user_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  conversation_id: z.string().uuid().optional(),
  title: z.string().min(1).max(200).optional(),
  notes: z.string().max(2000).optional(),
  description: z.string().max(2000).optional(),
  location_details: z.string().max(300).optional(),
  guest_email: guestEmailSchema.optional(),
  team_guest_user_ids: teamGuestsSchema,
  /** The duration of THIS appointment, in minutes (issue #3709) — absent, the type's. */
  duration_minutes: z.number().int().min(DURACAO_MINIMA_MIN).max(DURACAO_MAXIMA_MIN).optional(),
  participant_name: z.string().trim().min(1).max(120).optional(),
  participants: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
  /**
   * The reserved PLACE and how many people are coming (issue #4029). Absent, a service
   * without a place keeps booking as before;
   */
  space_id: z.string().uuid().optional(),
  party_size: z.number().int().min(1).max(100000).optional(),
  expected_service_revision: z.number().int().positive().optional(),
});

const changeSchema = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().positive().optional(),
    outcome_message_id: z.string().uuid().optional(),
    confirmation_next_at: z.string().datetime({ offset: true }).optional(),
    /** Rescheduling: the new start. The END keeps the length of the block that already exists (#3709). */
    starts_at: z.string().datetime({ offset: true }).optional(),
    /**
     * `rescheduled` does NOT come in here: rescheduling is requested by sending `starts_at`, and it's
     * its own movement — not a status you choose.
     */
    status: z.enum(["confirmed", "completed", "no_show"]).optional(),
    notes: z.string().max(2000).optional(),
    guest_email: guestEmailSchema.optional(),
    team_guest_user_ids: teamGuestsSchema,
    /** The text the grid draws on the block (#3776). It goes into the `.refine` below: */
    title: appointmentTitleSchema.optional(),
    /**
     * The duration the person chose (#4450) — the second door to the
     * #3709 field. Without this line the PATCH DISCARDED the number silently:
     */
    duration_minutes: z.number().int().min(DURACAO_MINIMA_MIN).max(DURACAO_MAXIMA_MIN).optional(),
  })
  .refine(
    (c) =>
      c.confirmation_next_at !== undefined ||
      c.starts_at !== undefined ||
      c.status !== undefined ||
      c.notes !== undefined ||
      c.guest_email !== undefined ||
      c.team_guest_user_ids !== undefined ||
      c.title !== undefined ||
      c.duration_minutes !== undefined,
    {
      message: "Enter at least one field to change.",
    },
  );

const cancelSchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int().positive().optional(),
  /**
   * ⚠️ MANDATORY, and it isn't bureaucracy: it's what the team reads when the time
   * is left open.
   */
  reason: z.string().min(3).max(500),
});

/** GET — what the grid draws. */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // `viewer`: looking at the calendar is this feature's least privilege.
  const authz = await requireRole("viewer", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = listSchema.safeParse({
    collective_only: url.searchParams.get("collective_only") ?? undefined,
    contact_id: url.searchParams.get("contact_id") ?? undefined,
    lead_id: url.searchParams.get("lead_id") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
    dia: url.searchParams.get("dia") ?? undefined,
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
    situacao: url.searchParams.get("situacao") ?? undefined,
    limite: url.searchParams.get("limite") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const supabase = await createClient();
  const result = await listaAgendamentos(supabase, activeOrg.orgId, {
    ...(parsed.data.collective_only !== undefined ? { somenteColetivas: parsed.data.collective_only } : {}),
    contactId: parsed.data.contact_id ?? null,
    leadId: parsed.data.lead_id ?? null,
    ownerUserId: parsed.data.owner_user_id ?? null,
    dia: parsed.data.dia ?? null,
    de: parsed.data.de ?? null,
    ate: parsed.data.ate ?? null,
    situacao: parsed.data.situacao ?? null,
    limite: parsed.data.limite ?? 200,
  });

  if (!result.ok) {
    // ⚠️ FOUR OF THE FIVE REFUSALS ARE THE CALLER'S ERROR — and the previous `else`
    // called them all a server failure.
    const recusa = {
      sem_alvo: { status: 422, code: "agenda_listagem_sem_recorte" },
      alvo_nao_e_lead: { status: 422, code: "agenda_listagem_alvo_nao_e_lead" },
      janela_invalida: { status: 422, code: "agenda_listagem_janela_invalida" },
      cursor_invalido: { status: 422, code: "agenda_listagem_cursor_invalido" },
      erro_interno: { status: 500, code: "internal_error" },
    } as const;
    const { status, code } = recusa[result.codigo];
    return fail(code, t(result.motivoParaOperador), status, { requestId });
  }

  // ─── GOOGLE'S OCCUPANCY COMES IN HERE, and not in `listaAgendamentos` ────────
  if (parsed.data.collective_only) return ok(result.agendamentos, { requestId });
  // The defect, measured in production on 2026-09-01: 114 events coming from Google in
  // the database, 1 of them in the drawn week, and the screen showing an empty calendar.
  const external: AppointmentInResponse[] = [];
  if (parsed.data.de && parsed.data.ate) {
    // SINGLE read of the screen's occupancy (`lib/agenda/ocupacao-externa`): the
    // server seed asks the SAME question and gets the SAME answer.
    const { donos: owners, erro: ownersError } = await donosDaAgenda(activeOrg.orgId);
    if (ownersError) {
      logger.warn("[agenda.agendamentos] donos da agenda não vieram", {
        erro: ownersError,
        requestId,
      });
    }

    const { blocos: blocks, erro: error } = await lerOcupacaoExterna(
      supabase,
      {
        organizationId: activeOrg.orgId,
        de: parsed.data.de,
        ate: parsed.data.ate,
      },
      owners,
    );

    if (error) {
      logger.warn("[agenda.agendamentos] ocupação do Google não veio", {
        erro: error,
        requestId,
      });
    }
    for (const e of blocks) {
      external.push({
        id: e.id,
        // A label, NEVER the event's title: the table has the `title` column and this
        // response doesn't read it.
        titulo: "Busy",
        donoId: e.donoId,
        iniciaEm: e.iniciaEm,
        terminaEm: e.terminaEm,
        situacao: "confirmed",
        // The three below exist to satisfy the list's contract, and are
        // empty because Google occupancy has none of them:
        fuso: "",
        contatoId: null,
        contatoNome: null,
        origem: "google_sync",
      });
    }
  }

  return ok([...result.agendamentos, ...external], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  return dispatch(req, bookSchema, marcarAgendamentoHandler, 201, true);
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  return dispatch(req, changeSchema, alterarAgendamentoHandler, 200);
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  return dispatch(req, cancelSchema, cancelarAgendamentoHandler, 200);
}

/** The three verbs' common path: identity, shape, handler, translation. */
async function dispatch<T>(
  req: NextRequest,
  schema: z.ZodType<T>,
  handler: (
    supabase: Awaited<ReturnType<typeof createClient>>,
    ctx: { organization_id: string; actor: Actor; requestId: string; idempotencyKey?: string },
    input: T,
  ) => Promise<Record<string, unknown>>,
  status: 200 | 201,
  acceptsIdempotencyKey = false,
): Promise<Response> {
  const requestId = randomUUID();

  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "agenda",
    role: "agent",
    scope: "mcp:write",
    // The SAME role as the calendar write MCP tools (`lib/mcp/tools/
    // agendamento.ts`, `requiresRole:
    tokenRole: "ai_operator",
  });
  if (!authz.ok) return authz.response;
  // `idioma` only comes in the session branch (`resolveAuthDual`); the token branch has
  // no person's language preference — it degrades to the default.
  const t = (text: string) => traduzir(text, authz.idioma ?? IDIOMA_PADRAO);
  const { supabase, organizationId, actor } = authz;

  const idempotencyKey = acceptsIdempotencyKey ? chaveDaRequisicao(req) : null;
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_failed", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  const capExceeded = await tetoDeEscritaDoToken(authz, "agenda", requestId);
  if (capExceeded) return capExceeded;

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      details: (parsed.error as z.ZodError).flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  try {
    const result = await handler(
      supabase,
      {
        // The organization comes from the VALIDATED COOKIE or the TOKEN ROW, never from
        // the body. Through the native MCP tool, it comes from the agent's context.
        organization_id: organizationId,
        actor,
        requestId,
        ...(idempotencyKey !== null ? { idempotencyKey } : {}),
      },
      parsed.data,
    );
    return ok(result, { requestId, status });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, t(err.message), err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }
}
