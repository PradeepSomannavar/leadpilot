import type pg from "pg";

import { idiomaDoTexto, type Idioma } from "@/lib/i18n/idiomas";

export async function idiomaDaOrganizacao(
  db: Pick<pg.PoolClient, "query">,
  org: string,
): Promise<Idioma> {
  const { rows } = await db.query<{ locale: string | null }>(
    "select locale from organizations where id=$1",
    [org],
  );
  return idiomaDoTexto(rows[0]?.locale ?? null);
}

export const IDIOMA_DA_CONVERSA: Record<Idioma, string> = {
  en: "English",
};
