import type { createClient } from "@/lib/supabase/server";

export type Admin = Awaited<ReturnType<typeof createClient>>;

export interface WithAdmin {
  admin: Awaited<ReturnType<typeof createClient>>;
}

export interface Request extends WithAdmin {
  orgId: string;
}
