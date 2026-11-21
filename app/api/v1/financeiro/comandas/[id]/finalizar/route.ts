/** FINALIZAR a comanda — as seis coisas numa transação só. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { finalizarSchema } from "@/lib/financeiro/comanda";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** O erro do banco vira resposta com nome. */
function traduzirErro(mensagem: string): { code: string; status: number; texto: string } | null {
  if (mensagem.includes("comanda_forbidden")) {
    return { code: "forbidden", status: 403, texto: "No permission to close tabs." };
  }
  if (mensagem.includes("comanda_nao_encontrada")) {
    return { code: "not_found", status: 404, texto: "Tab not found." };
  }
  if (mensagem.includes("comanda_cancelada")) {
    return { code: "conflict", status: 409, texto: "A canceled tab can't be closed." };
  }
  if (mensagem.includes("forma_sem_conta")) {
    return {
      code: "validation_failed",
      status: 422,
      texto:
        "This payment method doesn't have a destination account yet. Set it in Settings › Finance.",
    };
  }
  if (mensagem.includes("forma_de_pagamento_invalida")) {
    return { code: "validation_failed", status: 422, texto: "Invalid payment method." };
  }
  return null;
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — comanda é MÓDULO DE TABELA: sem `modulos_instalados` a
  // linha ativa as cinco tabelas não existem e a rota não existe.
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const lido = finalizarSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) {
    return fail("validation_failed", lido.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("fn_finalizar_comanda", {
    p_org: authz.org.orgId,
    p_sale: id,
    p_payment_method: lido.data.payment_method_id,
    p_loyalty_points: lido.data.loyalty_points,
  });

  if (error) {
    const traduzido = traduzirErro(error.message);
    if (traduzido) {
      return fail(traduzido.code as never, traduzido.texto, traduzido.status as never, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const desfecho = (data ?? {}) as { sale_id?: string; ja_finalizada?: boolean };

  // Auditar a chamada REPETIDA seria contar duas vezes o mesmo faturamento para
  // quem for ler o audit depois. A função diz qual das duas aconteceu.
  if (!desfecho.ja_finalizada) {
    await audit({
      action: "comanda.finalizada",
      resourceType: "sale",
      resourceId: id,
      requestId,
      metadata: {
        payment_method_id: lido.data.payment_method_id,
        loyalty_points: lido.data.loyalty_points,
      },
    });
  }

  return ok(desfecho, { requestId });
}
