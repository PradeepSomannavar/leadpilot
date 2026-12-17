/** REVERSE the tab. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { reverseSchema } from "@/lib/finance/service-order";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function translateError(message: string): { code: string; status: number; texto: string } | null {
  if (message.includes("estorno_forbidden")) {
    return {
      code: "forbidden",
      status: 403,
      texto: "Reversing a tab requires the manager role.",
    };
  }
  if (message.includes("comanda_nao_encontrada")) {
    return { code: "not_found", status: 404, texto: "Tab not found." };
  }
  if (message.includes("comanda_nao_finalizada")) {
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
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = reverseSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail(
      "validation_failed",
      // The reason is mandatory because a reversal without a reason is a hole in the till
      // that nobody can explain three months later.
      parsed.error.issues[0]?.message ?? "Enter the reason for the reversal.",
      422,
      { requestId },
    );
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("fn_estornar_comanda", {
    p_org: authz.org.orgId,
    p_sale: id,
    p_motivo: parsed.data.reason,
  });

  if (error) {
    const translated = translateError(error.message);
    if (translated) {
      return fail(translated.code as never, translated.texto, translated.status as never, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const outcome = (data ?? {}) as { sale_id?: string; ja_estornada?: boolean };

  if (!outcome.ja_estornada) {
    // ⚠️ THE REASON DOES NOT GO INTO THE AUDIT. It's free text of up to 500 characters
    // that one person writes about another ("reversed because the patient went …
    await audit({
      action: "comanda.estornada",
      resourceType: "sale",
      resourceId: id,
      requestId,
      metadata: { motivo_informado: true, motivo_chars: parsed.data.reason.length },
    });
  }

  return ok(outcome, { requestId });
}
