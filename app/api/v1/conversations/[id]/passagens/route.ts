/** GET /api/v1/conversations/[id]/passagens — o que a IA deixou para quem assume. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

/**
 * Teto de linhas. Uma conversa com dezenas de passagens é patológica (cada uma
 * é um episódio inteiro de ida e volta), mas "patológica" não é "impossível":
 */
const TETO_DE_PASSAGENS = 20;

/** As colunas que a tela lê. Um literal só — o supabase-js infere a linha do TIPO da string. */
const COLUNAS =
  "id, origem, motivo_codigo, title, body, notes, content, tentativas, cliente_avisado, aviso_motivo_codigo, caso_id, criado_em, reconhecido_em, reconhecido_por";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "passagens_de_atendimento" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  const supabase = await createClient();

  // A existência é confirmada ANTES: sem isto, uma conversa de outra organização
  // devolveria `[]` com 200, que se lê como "esta conversa não teve passagem …
  const { data: conversa } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data, error } = await supabase
    .from("passagens_de_atendimento")
    .select(COLUNAS)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .order("criado_em", { ascending: true })
    .limit(TETO_DE_PASSAGENS);

  if (error) {
    logger.error("[passagens] leitura falhou", {
      conversation_id: id,
      organization_id: org.orgId,
      error: error.message,
      requestId,
    });
    return fail("internal_error", t("Couldn't load the handoff's context."), 500, {
      requestId,
    });
  }

  const linhas = data ?? [];
  const nomes = await nomesDosAtendentes(org.orgId, linhas.map((l) => l.reconhecido_por));

  return ok(
    // `reconhecido_por` continua na linha mesmo sem nome: o dono é a VERDADE, o
    // nome é a cortesia.
    linhas.map((l) => ({ ...l, reconhecido_por_nome: nomes.get(l.reconhecido_por ?? "") ?? null })),
    { requestId },
  );
}
