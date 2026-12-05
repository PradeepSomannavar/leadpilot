import { applicationPort } from "@/lib/db";
import type { Idioma } from "@/lib/i18n/idiomas";

import { idiomaDoEmail } from "./idioma-do-email";

export async function organizationLocale(
  organizationId: string | null | undefined,
): Promise<string | null> {
  if (!organizationId) return null;
  if (!process.env.SUPABASE_DB_URL) return null;
  try {
    const row = await applicationPort().queryOne<{ locale: string | null }>(
      "select locale from organizations where id = $1 limit 1",
      [organizationId],
    );
    return row?.locale ?? null;
  } catch {
    return null;
  }
}

export async function organizationEmailLanguage(
  organizationId: string | null | undefined,
): Promise<Idioma> {
  return idiomaDoEmail({
    organizacao: await organizationLocale(organizationId),
    instalacao: process.env.APP_LOCALE,
  });
}
