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
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { COLUNAS_DO_PLANO, edicaoDoPlanoSchema } from "@/lib/schemas/cobranca-plano";
import { createAdminClient } from "@/lib/supabase/admin";

interface CurrentPlan {
  id: string;
  preco_cents: number;
  intervalo: string;
  arquivado_em: string | null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const admin = createAdminClient();
  const { id } = await params;
  // The ID enters the `.or()` filter below as TEXT: only UUIDs pass this point.
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Plan not found", 404, { requestId });
  }

  const body = edicaoDoPlanoSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Invalid plan edit", 400, { requestId, details: body.error.flatten() });
  }

  const { data: readResult, error: readError } = await admin
    .from("cobranca_planos")
    .select("id, preco_cents, intervalo, arquivado_em")
    .eq("id", id)
    .maybeSingle();
  if (readError) return fail("internal_error", "Couldn't read the plan", 500, { requestId });
  const current = readResult as CurrentPlan | null;
  if (!current) return fail("not_found", "Plan not found", 404, { requestId });

  const { arquivado: archived, ...fields } = body.data;
  const changesBilling =
    (fields.preco_cents !== undefined && fields.preco_cents !== Number(current.preco_cents)) ||
    (fields.intervalo !== undefined && fields.intervalo !== current.intervalo);
  if (changesBilling) {
    // Checked in the route, without a trigger. An assignment inserted between
    // this count and the UPDATE can pass; add a cobranca_planos trigger if this occurs.
    const { count, error } = await admin
      .from("cobranca_assinaturas")
      .select("organization_id", { count: "exact", head: true })
      .or(`plano_id.eq.${id},plano_agendado_id.eq.${id}`);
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
    archived === undefined ? {} : { arquivado_em: archived ? (current.arquivado_em ?? now) : null };
  const { data: plano, error } = await admin
    .from("cobranca_planos")
    .update({ ...fields, ...archivedAt, updated_at: now, updated_by: adminCtx.user.id })
    .eq("id", id)
    .select(COLUNAS_DO_PLANO)
    .single();
  if (error?.code === "23505") {
    return fail("state_conflict", "There's already a sign-up plan. Unmark the other one first.", 409, { requestId });
  }
  if (error || !plano) return fail("internal_error", "Couldn't save the plan", 500, { requestId });

  const arquivou = archived === true && current.arquivado_em === null;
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
  return ok(plano, { requestId });
}
