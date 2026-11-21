/** ESTORNAR a comanda. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { estornarSchema } from "@/lib/financeiro/comanda";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function traduzirErro(mensagem: string): { code: string; status: number; texto: string } | null {
  if (mensagem.includes("estorno_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Reversing a tab requires the manager role.",
    };
  }
  if (mensagem.includes("comanda_nao_encontrada")) {
    return { code: "not_found", status: 404, texto: "Tab not found." };
  }
  if (mensagem.includes("comanda_nao_finalizada")) {
    return {
      code: "conflict",
      status: 409,
      texto: "Only a closed tab can be reversed. An open tab is canceled.",
    };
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

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const lido = estornarSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) {
    return fail(
      "validation_failed",
      // O motivo é obrigatório porque um estorno sem motivo é um buraco no caixa
      // que ninguém consegue explicar três meses depois.
      lido.error.issues[0]?.message ?? "Enter the reason for the reversal.",
      422,
      { requestId },
    );
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("fn_estornar_comanda", {
    p_org: authz.org.orgId,
    p_sale: id,
    p_motivo: lido.data.reason,
  });

  if (error) {
    const traduzido = traduzirErro(error.message);
    if (traduzido) {
      return fail(traduzido.code as never, traduzido.texto, traduzido.status as never, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const desfecho = (data ?? {}) as { sale_id?: string; ja_estornada?: boolean };

  if (!desfecho.ja_estornada) {
    // ⚠️ O MOTIVO NÃO ENTRA NO AUDIT. Ele é texto livre de até 500 caracteres
    // que uma pessoa escreve sobre outra ("estornado porque a paciente passou …
    await audit({
      action: "comanda.estornada",
      resourceType: "sale",
      resourceId: id,
      requestId,
      metadata: { motivo_informado: true, motivo_chars: lido.data.reason.length },
    });
  }

  return ok(desfecho, { requestId });
}
