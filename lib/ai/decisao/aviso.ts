
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMAS, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";

import type { MotivoComRede } from "./cliente";
import { AVISO_DO_JEV, avisoDoJevNaCentral, TITULOS_ANTIGOS_DO_AVISO_DO_JEV } from "./textos";

type Admin = ReturnType<typeof createAdminClient>;


export const TITULOS_DO_AVISO_DO_JEV = [
  ...new Set(
    [AVISO_DO_JEV.titulo, ...TITULOS_ANTIGOS_DO_AVISO_DO_JEV].flatMap((title) =>
      IDIOMAS.map((i) => traduzir(title, i)),
    ),
  ),
];


const withoutOpenJevNotification = new Set<string>();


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
  withoutOpenJevNotification.delete(a.organizationId);
  const { title, body } = avisoDoJevNaCentral(
    a.motivo,
    a.temReserva,
    (t) => traduzir(t, a.idioma),
    a.quedaSustentada,
  );

  const severity = a.temReserva ? "warn" : "critical";
  const { data: openItems, error: searchError } = await admin
    .from("agent_inbox_items")
    .select("id, title, body, severity")
    .eq("organization_id", a.organizationId)
    .eq("kind", "other")
    .in("title", TITULOS_DO_AVISO_DO_JEV)
    .eq("status", "open")
    .limit(1);
  if (searchError) {
    logger.warn("busca do aviso do Jev falhou — aviso não aberto", {
      organization_id: a.organizationId,
      error: searchError.message,
    });
    return;
  }

  const opened = (openItems ?? [])[0] as { id: string; title: string; body: string; severity: string } | undefined;
  if (opened && opened.title === title && opened.body === body && opened.severity === severity) return;
  const { error } = opened
    ? await admin
        .from("agent_inbox_items")
        .update({ title, body, severity })
        .eq("id", opened.id)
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


export async function fecharAvisoDoJev(admin: Admin, organizationId: string): Promise<void> {
  if (withoutOpenJevNotification.has(organizationId)) return;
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
  withoutOpenJevNotification.add(organizationId);
}
