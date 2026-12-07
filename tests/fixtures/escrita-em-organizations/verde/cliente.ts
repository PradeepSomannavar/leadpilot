import type { createAdminClient } from "@/lib/supabase/admin";

export type Admin = ReturnType<typeof createAdminClient>;

export interface WithAdmin {
  admin: ReturnType<typeof createAdminClient>;
}

export interface Request extends WithAdmin {
  orgId: string;
}
