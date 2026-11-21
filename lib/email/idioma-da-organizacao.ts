/** O idioma da ORGANIZAÇÃO na hora de montar um e-mail (#4302). */
import { portaDaAplicacao } from "@/lib/db";
import type { Idioma } from "@/lib/i18n/idiomas";

import { idiomaDoEmail } from "./idioma-do-email";

/** O `organizations.locale` cru, ou `null` quando não dá para saber. */
export async function localeDaOrganizacao(
  organizationId: string | null | undefined,
): Promise<string | null> {
  if (!organizationId) return null;
  // Sem endereço do banco não há consulta a fazer — e a suíte unitária é
  // exatamente esse caso. Sair aqui evita abrir pool para descobrir isso.
  if (!process.env.SUPABASE_DB_URL) return null;
  try {
    const linha = await portaDaAplicacao().queryOne<{ locale: string | null }>(
      "select locale from organizations where id = $1 limit 1",
      [organizationId],
    );
    return linha?.locale ?? null;
  } catch {
    return null;
  }
}

/**
 * O idioma do e-mail de uma organização, pela cadeia
 * `organização → APP_LOCALE → pt-BR` (o destinatário não é conhecido aqui).
 */
export async function idiomaDoEmailDaOrganizacao(
  organizationId: string | null | undefined,
): Promise<Idioma> {
  return idiomaDoEmail({
    organizacao: await localeDaOrganizacao(organizationId),
    instalacao: process.env.APP_LOCALE,
  });
}
