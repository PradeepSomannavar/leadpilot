import type { SupabaseClient } from "@supabase/supabase-js";

import { ROLE_RANK, type Role } from "@/lib/auth/types";

type Notice = { kind: string; ref_kind: string | null };

export async function attachPaymentLink<T extends Notice>(
  admin: SupabaseClient,
  orgId: string,
  role: Role,
  items: readonly T[],
): Promise<Array<T | (T & { link_de_pagamento: string | null })>> {
  const ofSchedule = (i: Notice) => i.kind === "cobranca" && i.ref_kind === null;
  if (ROLE_RANK[role] < ROLE_RANK.admin || !items.some(ofSchedule)) return [...items];
  const { data, error } = await admin.from("billing_subscriptions").select("link_de_pagamento:payment_link").eq("organization_id", orgId).maybeSingle();
  const link = error ? null : ((data as { link_de_pagamento: string | null } | null)?.link_de_pagamento ?? null);
  return items.map((i) => (ofSchedule(i) ? { ...i, link_de_pagamento: link } : i));
}
