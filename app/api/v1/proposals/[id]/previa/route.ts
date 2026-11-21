// app/api/v1/proposals/[id]/previa/route.ts
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { montarPdfDaProposta, type PropostaParaPdf } from "@/lib/propostas/pdf-da-proposta";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** "VER COMO O CLIENTE RECEBE" — o PDF que o envio faria AGORA, sem enviar. */
export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // A mesma permissão de VER a proposta (`GET /api/v1/proposals/[id]`).
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const desligada = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (desligada) return desligada;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { id } = await ctx.params;
  const admin = createAdminClient();

  // `organization_id` vem do cookie (fonte confiável), nunca do path: proposta
  // de outra organização é a MESMA resposta de "não encontrada" que não existe.
  const { data } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!data) return fail("not_found", t("Proposal not found."), 404, { requestId });

  // `numero`/`ano` NÃO vêm da montagem: quem chama decide o que entra no
  // cabeçalho. O envio passa o número que acabou de alocar;
  const proposta = data as PropostaParaPdf & { numero: number | null; ano: number | null };
  const numero = proposta.numero ?? null;
  const ano = proposta.ano ?? null;
  const resultado = await montarPdfDaProposta(admin, authz.org.orgId, proposta, {
    numero,
    ano,
    t,
    // Rascunho não tem número ainda: onde ele apareceria, a prévia escreve que
    // não existe — em vez de mostrar `0000/0000` e parecer proposta pronta.
    previa: numero === null,
    // A prévia existe para a pessoa ver a proposta ENQUANTO a completa;
    permitirPendencias: true,
  });
  // Sem modelo confirmado é a MESMA recusa do envio (C1) — a prévia não cai no
  // PDF legado, que é o defeito que o C1 existe para acabar.
  if (!resultado.ok) return fail("validation_failed", resultado.motivo, 422, { requestId });

  return comIdDaRequisicao(new Response(new Uint8Array(resultado.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline; filename=previa-proposta.pdf",
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
    },
  }), requestId);
}
