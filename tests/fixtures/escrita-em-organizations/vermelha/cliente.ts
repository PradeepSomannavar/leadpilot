import type { createClient } from "@/lib/supabase/server";

export type Admin = Awaited<ReturnType<typeof createClient>>;

export interface ComAdmin {
  admin: Awaited<ReturnType<typeof createClient>>;
}

export interface Pedido extends ComAdmin {
  orgId: string;
}
