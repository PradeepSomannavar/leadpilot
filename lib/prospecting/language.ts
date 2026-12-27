import type pg from "pg";

import { textLanguage, type Idioma } from "@/lib/i18n/idiomas";

export async function organizationLanguage(
  db: Pick<pg.PoolClient, "query">,
  org: string,
): Promise<Idioma> {
  const { rows } = await db.query<{ locale: string | null }>(
    "select locale from organizations where id=$1",
    [org],
  );
  return textLanguage(rows[0]?.locale ?? null);
}

export const CONVERSATION_LANGUAGE: Record<Idioma, string> = {
  en: "English",
};
