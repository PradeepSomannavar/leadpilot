import { randomInt } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { strongPasswordSchema } from "@/lib/auth/schemas";
import { canWriteAsPlatformAdmin, type AuthUser } from "@/lib/auth/types";
import { logger } from "@/lib/logger";


export async function canCreateUserWithPassword(
  user: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope" | "support">,
  admin: SupabaseClient,
): Promise<boolean> {
  if (canWriteAsPlatformAdmin(user) && !user.support) return true;

  const { count, error } = await admin
    .from("organizations")
    .select("id", { count: "exact", head: true });
  if (error || count === null) {
    logger.warn("equipe: contagem de empresas falhou — criar com senha fica fechado", {
      code: error?.code,
    });
    return false;
  }
  return count <= 1;
}


const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";


export function generateTemporaryPassword(): string {
  for (;;) {
    const groups = Array.from({ length: 3 }, () =>
      Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""),
    );
    const password = groups.join("-");
    if (strongPasswordSchema.safeParse(password).success) return password;
  }
}
