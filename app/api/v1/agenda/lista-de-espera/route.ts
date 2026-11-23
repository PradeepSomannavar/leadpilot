/** WAITLIST — the queue, organization deadlines, and enrollment. */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import { inscreverNaEspera, configDaEspera } from "@/lib/agenda/encaixe-supabase";
import { configDaListaDeEsperaSchema, janelasDaEsperaSchema } from "@/lib/agenda/lista-de-espera";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const enrollmentSchema = z.strictObject({
  contact_id: z.uuid(),
  event_type_id: z.uuid(),
  owner_user_id: z.uuid().nullish(),
  janelas: janelasDaEsperaSchema.default([]),
  antecedencia_minima_horas: z.number().int().min(0).max(720).default(0),
  valido_ate: z.iso.datetime().nullish(),
  urgencia: z.number().int().min(-5).max(5).default(0),
  observacoes: z.string().trim().max(2000).nullish(),
  /** The person agreed to be notified. Without this, there is no enrollment (doc 208). */
  consentimento: z.literal(true),
});

async function whenModuleDisabled(requestId: string): Promise<Response | null> {
  if (await moduloLigado(createAdminClient(), "lista_de_espera")) return null;
  return fail("not_found", "Not found.", 404, { requestId });
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "calendar_waitlist" });
  if (!authz.ok) return authz.response;
  const disabled = await whenModuleDisabled(requestId);
  if (disabled) return disabled;

  const org = authz.org.orgId;
  const supabase = await createClient();
  const [{ data: organization, error: organizationError }, { data: rows, error }] = await Promise.all([
    supabase.from("organizations").select("settings").eq("id", org).single(),
    supabase
      .from("calendar_waitlist")
      .select(
        "id, contact_id, event_type_id, owner_user_id, status, urgencia, janelas, valido_ate, oferta_expira_em, consentimento_em, consentimento_origem, observacoes, created_at",
      )
      .eq("organization_id", org)
      .in("status", ["waiting", "offered"])
      .is("fora_da_fila_em", null)
      .order("urgencia", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(200),
  ]);
  if (error || organizationError) return fail("internal_error", "Couldn't load the queue.", 500, { requestId });

  const queue = rows ?? [];
  const [{ data: contacts }, { data: tipos }] = await Promise.all([
    supabase.from("contacts").select("id, name, display_name, phone_number").eq("organization_id", org)
      .in("id", [...new Set(queue.map((l) => l.contact_id))]),
    supabase.from("calendar_event_types").select("id, name").eq("organization_id", org)
      .in("id", [...new Set(queue.map((l) => l.event_type_id))]),
  ]);
  const names = new Map((contacts ?? []).map((c) => [c.id, nomeDoContato(c as ContatoNomeavel)]));
  const servicos = new Map((tipos ?? []).map((t) => [t.id, t.name]));

  const settings = organization.settings as Record<string, unknown> | null;
  const config = configDaListaDeEsperaSchema.safeParse(settings?.lista_de_espera);
  return ok(
    {
      config: config.success ? config.data : null,
      fila: queue.map((l) => ({
        ...l,
        contato: names.get(l.contact_id) ?? null,
        servico: servicos.get(l.event_type_id) ?? null,
      })),
    },
    { requestId },
  );
}

/** Organization deadlines and key. Reject incomplete deadlines: there are no defaults. */
export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "calendar_waitlist" });
  if (!authz.ok) return authz.response;
  const disabled = await whenModuleDisabled(requestId);
  if (disabled) return disabled;

  const parsed = configDaListaDeEsperaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Choose the three deadlines before turning on the waiting list.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const org = authz.org.orgId;
  const admin = createAdminClient();
  const { data, error: readError } = await admin.from("organizations").select("settings").eq("id", org).single();
  if (readError) return fail("internal_error", "Couldn't save.", 500, { requestId });
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...(data.settings as Record<string, unknown>), lista_de_espera: parsed.data } })
    .eq("id", org);
  if (error) return fail("internal_error", "Couldn't save.", 500, { requestId });

  void audit({
    action: "agenda.lista_de_espera_configurada",
    organizationId: org,
    actorUserId: authz.user.id,
    requestId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    metadata: parsed.data,
  });
  return ok(parsed.data, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "calendar_waitlist" });
  if (!authz.ok) return authz.response;
  const disabled = await whenModuleDisabled(requestId);
  if (disabled) return disabled;

  const org = authz.org.orgId;
  const admin = createAdminClient();
  if (!(await configDaEspera(admin, org))) {
    return fail("conflict", "The waiting list hasn't been turned on for this organization yet.", 409, { requestId });
  }

  const parsed = enrollmentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Check the sign-up details and the consent.", 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const request = parsed.data;

  const [{ data: contact }, { data: type }, { data: professional }] = await Promise.all([
    admin.from("contacts").select("id").eq("organization_id", org).eq("id", request.contact_id)
      .eq("is_blocked", false).eq("is_anonymized", false).maybeSingle(),
    admin.from("calendar_event_types").select("id").eq("organization_id", org).eq("id", request.event_type_id)
      .eq("is_active", true).maybeSingle(),
    request.owner_user_id
      ? admin.from("user_organizations").select("user_id").eq("organization_id", org)
          .eq("user_id", request.owner_user_id).is("revoked_at", null).maybeSingle()
      : Promise.resolve({ data: { user_id: null } }),
  ]);
  if (!contact) return fail("not_found", "Contact unavailable for the waiting list.", 404, { requestId });
  if (!type) return fail("not_found", "Service type unavailable.", 404, { requestId });
  if (!professional) return fail("not_found", "Professional not found.", 404, { requestId });

  const result = await inscreverNaEspera(admin, {
    organizationId: org,
    contactId: request.contact_id,
    eventTypeId: request.event_type_id,
    ownerUserId: request.owner_user_id ?? null,
    janelas: request.janelas,
    antecedenciaMinimaHoras: request.antecedencia_minima_horas,
    validoAte: request.valido_ate ? new Date(request.valido_ate) : null,
    urgencia: request.urgencia,
    observacoes: request.observacoes ?? null,
    consentimentoEm: new Date(),
    consentimentoOrigem: "tela",
    createdByKind: "user",
    createdByUserId: authz.user.id,
  });
  if (!result.inscrito) return fail("conflict", "Couldn't sign up.", 409, { requestId });

  if (!result.jaEstava) {
    void audit({
      action: "agenda.lista_de_espera_inscrito",
      organizationId: org,
      actorUserId: authz.user.id,
      requestId,
      resourceType: "calendar_waitlist",
      resourceId: result.esperaId,
      metadata: { event_type_id: request.event_type_id },
    });
  }
  return ok({ id: result.esperaId, ja_estava: result.jaEstava }, { requestId, status: 201 });
}
