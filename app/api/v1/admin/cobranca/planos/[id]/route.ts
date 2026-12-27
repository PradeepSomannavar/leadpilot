/**
 * PATCH /api/v1/admin/cobranca/planos/[id] — edit, mark as the sign-up plan,
 * archive, or unarchive (reseller billing spec §2.2, §7g).
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { editPlanSchema } from "@/lib/schemas/billing-plan";
import { createAdminClient } from "@/lib/supabase/admin";

const BILLING_PLAN_COLUMNS =
  "id, name, price_cents, currency, billing_interval, trial_days, max_seats, max_channels, ai_cap_usd_cents, default_at_signup, offered_to_customer, archived_at, created_at, updated_at";

type BillingPlanRow = {
  id: string;
  name: string;
  price_cents: number;
  currency: string;
  billing_interval: string;
  trial_days: number;
  max_seats: number | null;
  max_channels: number | null;
  ai_cap_usd_cents: number | null;
  default_at_signup: boolean;
  offered_to_customer: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

function mapPlanResponse(row: BillingPlanRow) {
  return {
    id: row.id,
    nome: row.name,
    preco_cents: row.price_cents,
    moeda: row.currency,
    intervalo: row.billing_interval === "year" ? "ano" : row.billing_interval === "month" ? "mes" : row.billing_interval,
    trial_dias: row.trial_days,
    max_assentos: row.max_seats,
    max_canais: row.max_channels,
    teto_ia_usd_cents: row.ai_cap_usd_cents,
    padrao_no_cadastro: row.default_at_signup,
    oferecido_ao_cliente: row.offered_to_customer,
    arquivado_em: row.archived_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

interface CurrentPlan {
  id: string;
  price_cents: number;
  billing_interval: string;
  archived_at: string | null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminWrite();
  } catch (err) {
    return platformAdminWriteFailure(err, requestId);
  }

  const admin = createAdminClient();
  const { id } = await params;
  // The ID enters the `.or()` filter below as TEXT: only UUIDs pass this point.
  if (!(await isModuleEnabled(admin, "cobranca")) || !z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Plan not found", 404, { requestId });
  }

  const body = editPlanSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Invalid plan edit", 400, { requestId, details: body.error.flatten() });
  }

  const { data: readResult, error: readError } = await admin
    .from("billing_plans")
    .select("id, price_cents, billing_interval, archived_at")
    .eq("id", id)
    .maybeSingle();
  if (readError) return fail("internal_error", "Couldn't read the plan", 500, { requestId });
  const current = readResult as CurrentPlan | null;
  if (!current) return fail("not_found", "Plan not found", 404, { requestId });

  const { arquivado: archived, ...fields } = body.data;
  const mappedInterval = fields.intervalo === undefined ? undefined : fields.intervalo === "ano" ? "year" : "month";
  const changesBilling =
    (fields.preco_cents !== undefined && fields.preco_cents !== Number(current.price_cents)) ||
    (mappedInterval !== undefined && mappedInterval !== current.billing_interval);
  if (changesBilling) {
    // Checked in the route, without a trigger. An assignment inserted between
    // this count and the UPDATE can pass; add a billing_plans trigger if this occurs.
    const { count, error } = await admin
      .from("billing_subscriptions")
      .select("organization_id", { count: "exact", head: true })
      .or(`plan_id.eq.${id},scheduled_plan_id.eq.${id}`);
    if (error) return fail("internal_error", "Couldn't check the subscribers", 500, { requestId });
    if ((count ?? 0) > 0) {
      return fail(
        "plano_com_assinantes",
        "This plan has subscribers: its price and interval can no longer change. Archive it and create another.",
        409,
        { requestId, details: { assinantes: count } },
      );
    }
  }

  const now = new Date().toISOString();
  const archivedAt =
    archived === undefined ? {} : { archived_at: archived ? (current.archived_at ?? now) : null };
  const updatePayload = {
    ...(fields.nome !== undefined ? { name: fields.nome } : {}),
    ...(fields.preco_cents !== undefined ? { price_cents: fields.preco_cents } : {}),
    ...(mappedInterval !== undefined ? { billing_interval: mappedInterval } : {}),
    ...(fields.trial_dias !== undefined ? { trial_days: fields.trial_dias } : {}),
    ...(fields.max_assentos !== undefined ? { max_seats: fields.max_assentos } : {}),
    ...(fields.max_canais !== undefined ? { max_channels: fields.max_canais } : {}),
    ...(fields.teto_ia_usd_cents !== undefined ? { ai_cap_usd_cents: fields.teto_ia_usd_cents } : {}),
    ...(fields.padrao_no_cadastro !== undefined ? { default_at_signup: fields.padrao_no_cadastro } : {}),
    ...(fields.oferecido_ao_cliente !== undefined ? { offered_to_customer: fields.oferecido_ao_cliente } : {}),
    ...archivedAt,
    updated_at: now,
    updated_by: adminCtx.user.id,
  };
  const { data: plano, error } = await admin
    .from("billing_plans")
    .update(updatePayload)
    .eq("id", id)
    .select(BILLING_PLAN_COLUMNS)
    .single();
  if (error?.code === "23505") {
    return fail("state_conflict", "There's already a sign-up plan. Unmark the other one first.", 409, { requestId });
  }
  if (error || !plano) return fail("internal_error", "Couldn't save the plan", 500, { requestId });

  const arquivou = archived === true && current.archived_at === null;
  void audit({
    action: arquivou ? "cobranca.plano_arquivado" : "cobranca.plano_salvo",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_plano",
    resourceId: id,
    requestId,
    metadata: { ...body.data },
  });
  return ok(mapPlanResponse(plano as BillingPlanRow), { requestId });
}
