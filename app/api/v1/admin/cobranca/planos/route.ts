/**
 * POST /api/v1/admin/cobranca/planos — the installation owner creates a billing
 * plan (reseller billing spec §2.2, §7g).
 */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  platformAdminWriteFailure,
  requirePlatformAdminWrite,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { installationProvider } from "@/lib/billing/settings";
import { ASAAS_CURRENCIES } from "@/lib/billing/vocabulary";
import { isModuleEnabled } from "@/lib/installation/modules";
import { newPlanSchema } from "@/lib/schemas/billing-plan";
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

export async function POST(req: NextRequest) {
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
  if (!(await isModuleEnabled(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });

  const body = newPlanSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Invalid plan", 400, { requestId, details: body.error.flatten() });
  }
  // Migration 9332: Asaas has no currency support and would charge the amount as BRL.
  // When connected, non-BRL plans are rejected here with a clear message, not at checkout.
  const moeda = body.data.moeda ?? "BRL";
  if (!ASAAS_CURRENCIES.includes(moeda) && (await installationProvider()) === "asaas") {
    return fail("validation_failed", "Asaas only charges in reais. For dollars or euros, connect Stripe.", 422, { requestId });
  }

  const insertPayload = {
    name: body.data.nome,
    price_cents: body.data.preco_cents,
    ...(body.data.moeda !== undefined ? { currency: body.data.moeda } : {}),
    billing_interval: body.data.intervalo === "ano" ? "year" : "month",
    trial_days: body.data.trial_dias,
    ...(body.data.max_assentos !== undefined ? { max_seats: body.data.max_assentos } : {}),
    ...(body.data.max_canais !== undefined ? { max_channels: body.data.max_canais } : {}),
    ...(body.data.teto_ia_usd_cents !== undefined ? { ai_cap_usd_cents: body.data.teto_ia_usd_cents } : {}),
    ...(body.data.padrao_no_cadastro !== undefined ? { default_at_signup: body.data.padrao_no_cadastro } : {}),
    ...(body.data.oferecido_ao_cliente !== undefined ? { offered_to_customer: body.data.oferecido_ao_cliente } : {}),
    updated_by: adminCtx.user.id,
  };

  const { data: plano, error } = await admin
    .from("billing_plans")
    .insert(insertPayload)
    .select(BILLING_PLAN_COLUMNS)
    .single();
  if (error?.code === "23505") {
    return fail("state_conflict", "There's already a sign-up plan. Unmark the other one first.", 409, { requestId });
  }
  if (error || !plano) return fail("internal_error", "Couldn't save the plan", 500, { requestId });

  void audit({
    action: "cobranca.plano_salvo",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    resourceType: "cobranca_plano",
    resourceId: plano.id,
    requestId,
    metadata: { criado: true, ...body.data },
  });
  return ok(mapPlanResponse(plano as BillingPlanRow), { status: 201, requestId });
}
