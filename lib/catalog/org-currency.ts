import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_CURRENCY } from "@/lib/money";


export async function organizationCurrency(
  supabase: SupabaseClient,
  orgId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("organizations")
    .select("currency")
    .eq("id", orgId)
    .maybeSingle();

  const declared = (data as { currency?: string | null } | null)?.currency;
  if (declared) return declared;



  const reason = error?.message ?? "the organization's row didn't come (RLS or removed)";
  console.error("[moeda-da-org] caiu no padrão", { orgId, motivo: reason });
  void import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureMessage(`[moeda-da-org] caiu no padrão: ${reason}`, {
        level: "warning",
        tags: { subsystem: "catalogo" },
        extra: { organization_id: orgId },
      });
    })
    .catch(() => {
      /* sem Sentry configurado: o console.error acima é o que resta */
    });

  return DEFAULT_CURRENCY;
}
