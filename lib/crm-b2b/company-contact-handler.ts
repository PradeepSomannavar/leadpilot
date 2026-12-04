import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { createContactHandler } from "@/app/api/v1/contacts/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { createPersonHandler, linkContactToPersonHandler } from "@/lib/crm-b2b/people-handler";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

type SB = SupabaseClient;

export function corpoDoContatoDaEmpresa(phone: z.ZodTypeAny) {
  return z.object({
    full_name: z.string().trim().min(1).max(200),
    job_title: z.string().trim().max(200).optional().nullable(),
    is_decision_maker: z.boolean().optional(),
    email: z.string().trim().email("Invalid email.").optional().nullable().or(z.literal("")),
    phone_number: phone.optional(),
  });
}

export interface ContatoDaEmpresaInput {
  full_name: string;
  job_title?: string | null;
  is_decision_maker?: boolean;
  email?: string | null;
  phone_number?: string;
}

function err(ctx: HandlerCtx, status: number, code: string, message: string): never {
  throw new ApiError(status, code, undefined, ctx.requestId, message);
}

/**
 * Desfaz com a chave de serviço: o atendente que cadastrou pode não ter
 * permissão de apagar (RLS de delete é de gerente).
 */
async function undo(
  ctx: HandlerCtx,
  actorUserId: string,
  createdItems: { personId?: string; contactId?: string },
): Promise<void> {
  const admin = createAdminClient();
  if (createdItems.contactId) {
    const { error } = await admin
      .from("contacts")
      .delete()
      .eq("organization_id", ctx.organization_id)
      .eq("id", createdItems.contactId);
    if (error) {
      logger.error("company_contact.rollback_contact_failed", {
        organization_id: ctx.organization_id,
        contact_id: createdItems.contactId,
        request_id: ctx.requestId,
        code: error.code,
      });
    } else {
      await audit({
        action: "contact.deleted",
        actorUserId,
        organizationId: ctx.organization_id,
        resourceType: "contact",
        resourceId: createdItems.contactId,
        requestId: ctx.requestId,
        bypassedRls: true,
        metadata: { reason: "rollback", origin: "company_contact_create" },
      });
    }
  }
  if (createdItems.personId) {
    const { error } = await admin
      .from("people")
      .delete()
      .eq("organization_id", ctx.organization_id)
      .eq("id", createdItems.personId);
    if (error) {
      logger.error("company_contact.rollback_person_failed", {
        organization_id: ctx.organization_id,
        person_id: createdItems.personId,
        request_id: ctx.requestId,
        code: error.code,
      });
    } else {
      await audit({
        action: "people.deleted",
        actorUserId,
        organizationId: ctx.organization_id,
        resourceType: "people",
        resourceId: createdItems.personId,
        requestId: ctx.requestId,
        bypassedRls: true,
        metadata: { reason: "rollback", origin: "company_contact_create" },
      });
    }
  }
}

export async function createCompanyContactHandler(
  supabase: SB,
  ctx: HandlerCtx,
  actorUserId: string,
  companyId: string,
  input: ContatoDaEmpresaInput,
) {
  const { data: company, error: companyErr } = await supabase
    .from("companies")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("id", companyId)
    .maybeSingle();
  if (companyErr) err(ctx, 500, "internal_error", companyErr.message);
  if (!company) err(ctx, 404, "not_found", "Company not found.");

  const person = await createPersonHandler(supabase, ctx, actorUserId, {
    full_name: input.full_name,
    email: input.email || null,
    company_id: companyId,
    job_title: input.job_title || null,
    is_decision_maker: input.is_decision_maker ?? false,
  });

  const hasContact = Boolean(input.phone_number || input.email);
  if (!hasContact) return { person, contact: null, company_id: companyId };

  const createdItemsLocal: { personId?: string; contactId?: string } = { personId: person.id as string };
  try {
    const { contact } = await createContactHandler(supabase, ctx, {
      name: input.full_name,
      ...(input.phone_number ? { phone_number: input.phone_number } : {}),
      ...(input.email ? { email: input.email } : {}),
      source: "manual",
    });
    createdItemsLocal.contactId = contact.id;

    await linkContactToPersonHandler(supabase, ctx, actorUserId, contact.id, person.id as string);

    return { person, contact, company_id: companyId };
  } catch (e) {
    await undo(ctx, actorUserId, createdItemsLocal);
    throw e;
  }
}
