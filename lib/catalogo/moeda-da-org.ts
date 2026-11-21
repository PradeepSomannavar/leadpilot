import type { SupabaseClient } from "@supabase/supabase-js";

import { MOEDA_PADRAO } from "@/lib/money";

/** A moeda que a organização declarou — a fonte de `catalog_products.moeda`. */
export async function moedaDaOrganizacao(
  supabase: SupabaseClient,
  orgId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("organizations")
    .select("currency")
    .eq("id", orgId)
    .maybeSingle();

  const declarada = (data as { currency?: string | null } | null)?.currency;
  if (declarada) return declarada;

  // Cai no padrão sem derrubar o cadastro (doutrina acima), mas o silêncio
  // tem que deixar RASTRO:
  const motivo = error?.message ?? "the organization's row didn't come (RLS or removed)";
  console.error("[moeda-da-org] caiu no padrão", { orgId, motivo });
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureMessage(`[moeda-da-org] caiu no padrão: ${motivo}`, {
        level: "warning",
        tags: { subsystem: "catalogo" },
        extra: { organization_id: orgId },
      });
    })
    .catch(() => {
      /* sem Sentry configurado: o console.error acima é o que resta */
    });

  return MOEDA_PADRAO;
}
