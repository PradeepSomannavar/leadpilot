import { randomInt } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { senhaForteSchema } from "@/lib/auth/schemas";
import { escreveComoPlatformAdmin, type AuthUser } from "@/lib/auth/types";
import { logger } from "@/lib/logger";

/**
 * QUEM pode criar a pessoa já com senha, sem convite (#3876, decisão do dono
 * do produto, doc 310 alternativa A).
 */
export async function podeCriarPessoaComSenha(
  user: Pick<AuthUser, "is_platform_admin" | "platform_admin_scope" | "support">,
  admin: SupabaseClient,
): Promise<boolean> {
  if (escreveComoPlatformAdmin(user) && !user.support) return true;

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

/**
 * Alfabeto da senha provisória: sem os caracteres que se confundem lidos em voz
 * alta ou copiados à mão (0/O, 1/l/I), porque a senha é entregue por quem …
 */
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/** Senha provisória gerada pelo SERVIDOR — quem administra não a escolhe. */
export function gerarSenhaProvisoria(): string {
  for (;;) {
    const grupos = Array.from({ length: 3 }, () =>
      Array.from({ length: 4 }, () => ALFABETO[randomInt(ALFABETO.length)]).join(""),
    );
    const senha = grupos.join("-");
    if (senhaForteSchema.safeParse(senha).success) return senha;
  }
}
