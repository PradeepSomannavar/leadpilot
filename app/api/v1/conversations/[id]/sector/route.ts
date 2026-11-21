import { requireSupportWrite } from "@/lib/impersonate/support";
/** PUT /api/v1/conversations/[id]/sector — a FILA de uma conversa (migration 9062). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { seSetoresDesligado } from "@/lib/atendimento/setores-modulo";
import { definirSetorDaConversa } from "@/lib/atendimento/setor-da-conversa";
import { requireRole } from "@/lib/auth/require-role";
import { conversationSectorSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function PUT(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const moduloDesligado = await seSetoresDesligado(requestId);
  if (moduloDesligado) return moduloDesligado;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId; // fonte confiável (cookie validado), nunca o body

  let input;
  try {
    input = await validateRequest(conversationSectorSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  // A escrita passa pelo cliente da SESSÃO: quem não enxerga a conversa não
  // escolhe a fila dela (a RLS de sempre, sem exceção para esta rota), e o …
  const supabase = await createClient();
  const resultado = await definirSetorDaConversa({
    db: supabase,
    admin: createAdminClient(),
    organizationId: orgId,
    conversationId: id,
    sectorId: input.sector_id,
    origem: "manual",
    // Gente sempre pode corrigir a classificação — inclusive a que a IA fez.
    sobrescreverSetorManual: true,
    ator: { tipo: "user", userId: authz.user.id },
    requestId,
    // Já conferido acima, antes de autorizar: não pagamos a segunda consulta.
    moduloJaConferido: true,
  });

  if (!resultado.ok) {
    switch (resultado.motivo) {
      case "conversa_nao_encontrada":
        return fail("not_found", t("Conversation not found."), 404, { requestId });
      case "setor_inexistente":
        return fail("unprocessable_entity", t("Department doesn't exist in this organization."), 422, {
          requestId,
        });
      case "conversa_encerrada":
        return fail("conflict", t("The conversation is closed and no longer accepts a department."), 409, {
          requestId,
        });
      case "falha_ao_gravar":
        return fail("internal_error", resultado.mensagem, 500, { requestId });
      default:
        // `setor_manual_preservado`, `limpeza_nao_permitida` e `setores_desligados`
        // não são alcançáveis daqui: origem `manual` e módulo já conferido.
        return fail("internal_error", resultado.mensagem, 500, { requestId });
    }
  }

  // Sem `emit_event` de propósito: nenhuma tela acompanha a fila ao vivo nesta
  // fatia, e evento sem consumidor é exatamente o que o #3697 tirou da …

  return ok({ id, sector_id: resultado.para, redistribuiu: resultado.redistribuiu }, { requestId });
}

/** GET /api/v1/conversations/[id]/sector — a fila atual da conversa. */
export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const moduloDesligado = await seSetoresDesligado(requestId);
  if (moduloDesligado) return moduloDesligado;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .select("id, sector_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", "Conversation not found.", 404, { requestId });

  const sectorId = (data as { sector_id: string | null }).sector_id;
  if (!sectorId) return ok({ sector: null }, { requestId });

  const { data: setor } = await createAdminClient()
    .from("attendant_sectors")
    .select("id, name, schedule")
    .eq("organization_id", orgId)
    .eq("id", sectorId)
    .maybeSingle();

  return ok({ sector: setor ?? { id: sectorId, name: null, schedule: {} } }, { requestId });
}
