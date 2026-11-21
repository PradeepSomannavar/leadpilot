/** POST /api/v1/admin/tenants/[id]/delete — exclusão DEFINITIVA de um tenant. */
import { type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { excluirOrganizacao, ExclusaoInterrompida, ExclusaoRecusada } from "@/lib/tenants/exclusao";

const bodySchema = z.object({
  /** O slug da organização, digitado pelo admin — a confirmação de que sabe o que está apagando. */
  confirmacao: z.string().min(1).max(200),
  motivo: z
    .string()
    .trim()
    .min(10, "The reason must have at least 10 characters")
    .max(500, "The reason must have at most 500 characters"),
});

const STATUS_DA_RECUSA: Record<ExclusaoRecusada["codigo"], number> = {
  not_found: 404,
  state_conflict: 409,
  exclusao_com_cobranca_pendente: 409,
  exclusao_com_assinatura_viva: 409,
  provedor_indisponivel: 503,
  confirmacao_divergente: 400,
  motivo_curto: 400,
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("not_found", "Tenant not found", 404, { requestId });
  }

  const supportDenied = await requireSupportWrite(id);
  if (supportDenied) return supportDenied;

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return fail(
      "validation_failed",
      "Enter the confirmation and the reason (at least 10 characters).",
      400,
      {
        requestId,
      },
    );
  }

  try {
    const resultado = await excluirOrganizacao(createAdminClient(), {
      orgId: id,
      atorId: adminCtx.user.id,
      confirmacao: body.confirmacao.trim(),
      motivo: body.motivo,
      requestId,
    });
    return ok(resultado, { requestId });
  } catch (err) {
    if (err instanceof ExclusaoRecusada) {
      return fail(err.codigo, err.message, STATUS_DA_RECUSA[err.codigo], { requestId });
    }
    if (err instanceof ExclusaoInterrompida) {
      logger.error("[admin.tenants.delete] exclusão interrompida depois do commit", {
        requestId,
        organization_id: id,
        erro: err.message,
      });
      return fail(
        "internal_error",
        "The deletion may already be confirmed in the database, but the cleanup (WhatsApp, files, logins) didn't finish. Try again with the same identifier: the new attempt picks up where it stopped.",
        500,
        { requestId },
      );
    }
    logger.error("[admin.tenants.delete] exclusão falhou", {
      requestId,
      organization_id: id,
      erro: err instanceof Error ? err.message : String(err),
    });
    return fail(
      "internal_error",
      "The deletion wasn't completed. Nothing was deleted from the database — try again.",
      500,
      { requestId },
    );
  }
}
