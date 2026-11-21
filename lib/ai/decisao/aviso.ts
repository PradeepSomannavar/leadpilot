/**
 * O AVISO DO JEV NA CENTRAL — para a falha que não passa sozinha, e que se
 * fecha sozinho quando o Jev volta a responder.
 */
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

import type { MotivoComRede } from "./cliente";
import { AVISO_DO_JEV, avisoDoJevNaCentral, TITULOS_ANTIGOS_DO_AVISO_DO_JEV } from "./textos";

type Admin = ReturnType<typeof createAdminClient>;

/** Todo título que já foi deste aviso, em todo idioma visível. */
export const TITULOS_DO_AVISO_DO_JEV = [
  ...new Set(
    [AVISO_DO_JEV.titulo, ...TITULOS_ANTIGOS_DO_AVISO_DO_JEV].flatMap((titulo) =>
      IDIOMAS.map((i) => traduzir(titulo, i)),
    ),
  ),
];

/**
 * Organizações em que ESTE processo já sabe que não há aviso do Jev aberto.
 * Sem esta memória, cada medição bem-sucedida faria uma escrita na Central.
 */
const semAvisoDoJevAberto = new Set<string>();

/**
 * Abre o aviso, ou ATUALIZA o aberto para o desfecho de agora (motivo, se a
 * reserva mediu, gravidade):
 */
export async function avisarNaCentral(
  admin: Admin,
  a: {
    organizationId: string;
    idioma: Idioma;
    motivo: MotivoComRede;
    temReserva: boolean;
    quedaSustentada?: boolean;
  },
): Promise<void> {
  semAvisoDoJevAberto.delete(a.organizationId);
  const { title, body } = avisoDoJevNaCentral(
    a.motivo,
    a.temReserva,
    (t) => traduzir(t, a.idioma),
    a.quedaSustentada,
  );
  // Sem reserva, o clima parou de vez: ninguém é chamado quando o cliente se irrita.
  const severity = a.temReserva ? "warn" : "critical";
  const { data: abertos, error: erroDaBusca } = await admin
    .from("agent_inbox_items")
    .select("id, title, body, severity")
    .eq("organization_id", a.organizationId)
    .eq("kind", "other")
    .in("title", TITULOS_DO_AVISO_DO_JEV)
    .eq("status", "open")
    .limit(1);
  if (erroDaBusca) {
    logger.warn("busca do aviso do Jev falhou — aviso não aberto", {
      organization_id: a.organizationId,
      error: erroDaBusca.message,
    });
    return;
  }

  const aberto = (abertos ?? [])[0] as { id: string; title: string; body: string; severity: string } | undefined;
  if (aberto && aberto.title === title && aberto.body === body && aberto.severity === severity) return;
  const { error } = aberto
    ? await admin
        .from("agent_inbox_items")
        .update({ title, body, severity })
        .eq("id", aberto.id)
        .eq("organization_id", a.organizationId)
    : await admin.from("agent_inbox_items").insert({
        organization_id: a.organizationId,
        kind: "other",
        severity,
        title,
        body,
      });
  if (error) {
    logger.warn("aviso do Jev na Central não foi gravado", {
      organization_id: a.organizationId,
      error: error.message,
    });
  }
}

/** O Jev voltou a responder: o aviso aberto deixa de ser verdade e se fecha. */
export async function fecharAvisoDoJev(admin: Admin, organizationId: string): Promise<void> {
  if (semAvisoDoJevAberto.has(organizationId)) return;
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("kind", "other")
    .in("title", TITULOS_DO_AVISO_DO_JEV)
    .eq("status", "open");
  if (error) {
    logger.warn("aviso do Jev não foi fechado", { organization_id: organizationId, error: error.message });
    return;
  }
  semAvisoDoJevAberto.add(organizationId);
}
