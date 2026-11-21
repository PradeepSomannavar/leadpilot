/** A FIDELIDADE — saldo e extrato de um cliente. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const LIMITE_DO_EXTRATO = 100;

const movimentoSchema = z.object({
  contact_id: z.string().uuid(),
  /**
   * Assinado: ganhar é positivo, resgatar é negativo. Zero é recusado porque um
   * movimento que não move nada só polui o extrato que explica o saldo.
   */
  points: z.number().int().min(-100_000).max(100_000).refine((v) => v !== 0, {
    message: "The movement must add or subtract some points.",
  }),
  reason: z.string().min(3).max(200),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 — `loyalty_ledger` é tabela do módulo `financeiro`: sem ele instalado a
  // rota não existe (404), mesmo molde das rotas de comandas.
  if (!(await moduloLigado(createAdminClient(), "financeiro"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const authz = await requireRole("viewer", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const contactId = new URL(req.url).searchParams.get("contact_id");
  if (!contactId) {
    return fail("validation_failed", "Informe o contato.", 422, { requestId });
  }

  const supabase = await createClient();

  const { data: saldo, error: erroSaldo } = await supabase.rpc("fn_saldo_de_fidelidade", {
    p_org: authz.org.orgId,
    p_contact: contactId,
  });
  if (erroSaldo) return fail("internal_error", erroSaldo.message, 500, { requestId });

  const { data: extrato, error } = await supabase
    .from("loyalty_ledger")
    .select("id, points, reason, sale_id, created_at")
    .eq("contact_id", contactId)
    .order("created_at", { ascending: false })
    .limit(LIMITE_DO_EXTRATO);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ contact_id: contactId, saldo: saldo ?? 0, extrato: extrato ?? [] }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 — `loyalty_ledger` é tabela do módulo `financeiro`: sem ele instalado a
  // rota não existe (404), mesmo molde das rotas de comandas.
  if (!(await moduloLigado(createAdminClient(), "financeiro"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const lido = movimentoSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) {
    return fail("validation_failed", lido.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("loyalty_ledger")
    .insert({
      organization_id: authz.org.orgId,
      contact_id: lido.data.contact_id,
      points: lido.data.points,
      reason: lido.data.reason,
      created_by_user_id: authz.user.id,
    })
    .select("id, points, reason, created_at")
    .single();

  if (error) {
    if (error.code === "23503") {
      return fail("validation_failed", "Invalid contact.", 422, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  // ⚠️ O MOTIVO NÃO ENTRA NO AUDIT, e aqui a linha é ainda mais direta que no
  // estorno:
  await audit({
    action: lido.data.points > 0 ? "fidelidade.ponto_dado" : "fidelidade.ponto_resgatado",
    resourceType: "contact",
    resourceId: lido.data.contact_id,
    requestId,
    metadata: {
      points: lido.data.points,
      motivo_informado: true,
      motivo_chars: lido.data.reason.length,
    },
  });

  return ok(data, { requestId });
}
