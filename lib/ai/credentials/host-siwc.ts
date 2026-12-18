import { SIWC_HOST_KEY, newSiwcHostId } from "@/lib/ai/points/subscription-pkce";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

/** SIWC identifies the VPS separately from an OAuth client/account. */
export async function readOrCreateSiwcHostId(admin: Admin): Promise<string | null> {
  const { data: existing } = await admin
    .from("platform_config")
    .select("value")
    .eq("key", SIWC_HOST_KEY)
    .maybeSingle();
  if (typeof existing?.value === "string" && /^urn:uuid:[0-9a-f-]{36}$/i.test(existing.value)) {
    return existing.value;
  }

  const hostId = newSiwcHostId();
  const { error } = await admin.from("platform_config").insert({
    key: SIWC_HOST_KEY,
    value: hostId,
    is_secret: false,
    seeded_from_env: false,
  });
  if (!error) return hostId;

  // A unique-key race is harmless: read the winner. Any other failure fails
  // closed, since an ephemeral host id would split one VPS into fake hosts.
  const { data: winner } = await admin
    .from("platform_config")
    .select("value")
    .eq("key", SIWC_HOST_KEY)
    .maybeSingle();
  return typeof winner?.value === "string" && /^urn:uuid:[0-9a-f-]{36}$/i.test(winner.value)
    ? winner.value
    : null;
}
