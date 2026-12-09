import { SIWC_HOST_KEY, newSiwcHostId } from "@/lib/ai/pontos/pkce-da-assinatura";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** SIWC identifies the VPS separately from an OAuth client/account. */
export async function readOrCreateSiwcHostId(admin: Admin): Promise<string | null> {
  const { data: existing } = await admin
    .from("platform_config")
    .select("valor")
    .eq("chave", SIWC_HOST_KEY)
    .maybeSingle();
  if (typeof existing?.valor === "string" && /^urn:uuid:[0-9a-f-]{36}$/i.test(existing.valor)) {
    return existing.valor;
  }

  const hostId = newSiwcHostId();
  const { error } = await admin.from("platform_config").insert({
    chave: SIWC_HOST_KEY,
    valor: hostId,
    eh_segredo: false,
    semeado_do_env: false,
  });
  if (!error) return hostId;

  // A unique-key race is harmless: read the winner. Any other failure fails
  // closed, since an ephemeral host id would split one VPS into fake hosts.
  const { data: winner } = await admin
    .from("platform_config")
    .select("valor")
    .eq("chave", SIWC_HOST_KEY)
    .maybeSingle();
  return typeof winner?.valor === "string" && /^urn:uuid:[0-9a-f-]{36}$/i.test(winner.valor)
    ? winner.valor
    : null;
}
