/** FEE AGREEMENTS — the case's billing model (fixed, success-based, or mixed). */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const MODULE_NOT_INSTALLED =
  "The fees module isn't installed on this installation. Ask the administrator to install it in Installation settings › Modules.";

function moduleNotInstalled(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}

const createSchema = z
  .object({
    lead_id: z.string().uuid().nullish(),
    modelo: z.enum(["fixo", "exito", "misto"]),
    valor_fixo_cents: z.number().int().min(1).nullish(),
    percentual_exito: z.number().min(0.01).max(100).nullish(),
    repasse_advogado_pct: z.number().min(0).max(100).nullish(),
  })
  .refine(
    (v) =>
      (v.modelo === "fixo" && v.valor_fixo_cents != null) ||
      (v.modelo === "exito" && v.percentual_exito != null) ||
      (v.modelo === "misto" && v.valor_fixo_cents != null && v.percentual_exito != null),
    { message: "The chosen model requires the corresponding amount/percentage." },
  );

const FEE_MODEL_TO_DB = {
  fixo: "fixed",
  exito: "success_fee",
  misto: "mixed",
} as const;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "honorarios_contratos" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const leadId = url.searchParams.get("lead_id");

  const supabase = await createClient();
  let q = supabase
    .from("fee_contracts")
    .select(
      "id, lead_id, fee_model, fixed_amount_cents, success_fee_pct, lawyer_share_pct, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(200);
  if (leadId) q = q.eq("lead_id", leadId);

  const { data, error } = await q;
  if (error) {
    if (moduleNotInstalled(error)) {
      return fail("module_not_installed", MODULE_NOT_INSTALLED, 409, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "honorarios_contratos" });
  if (!authz.ok) return authz.response;

  const parsedBody = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) {
    return fail("validation_failed", parsedBody.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // The table owner checks the `lead_id` foreign key, bypassing RLS:
  if (parsedBody.data.lead_id) {
    const { data: lead } = await supabase
      .from("crm_leads")
      .select("id")
      .eq("id", parsedBody.data.lead_id)
      .eq("organization_id", authz.org.orgId)
      .maybeSingle();
    if (!lead) {
      return fail("validation_failed", "Invalid lead for this organization.", 422, {
        requestId,
      });
    }
  }

  const { data, error } = await supabase
    .from("fee_contracts")
    .insert({
      organization_id: authz.org.orgId,
      lead_id: parsedBody.data.lead_id ?? null,
      fee_model: FEE_MODEL_TO_DB[parsedBody.data.modelo],
      fixed_amount_cents: parsedBody.data.valor_fixo_cents ?? null,
      success_fee_pct: parsedBody.data.percentual_exito ?? null,
      lawyer_share_pct: parsedBody.data.repasse_advogado_pct ?? null,
    })
    .select("id, lead_id, fee_model, fixed_amount_cents, success_fee_pct, lawyer_share_pct")
    .single();

  if (error) {
    if (moduleNotInstalled(error)) {
      return fail("module_not_installed", MODULE_NOT_INSTALLED, 409, { requestId });
    }
    if (error.code === "23503") {
      return fail("validation_failed", "Invalid lead for this organization.", 422, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  await audit({
    action: "honorarios.contrato_criado",
    resourceType: "honorarios_contrato",
    resourceId: data.id,
    requestId,
    metadata: { modelo: data.fee_model, lead_id: data.lead_id },
  });

  return ok(data, { requestId });
}
