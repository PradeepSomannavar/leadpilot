import type { createAdminClient } from "@/lib/supabase/admin";

export type Admin = ReturnType<typeof createAdminClient>;

export interface ComAdmin {
  admin: ReturnType<typeof createAdminClient>;
}

export interface Pedido extends ComAdmin {
  orgId: string;
}
