/** O IDIOMA DA ORGANIZAÇÃO, para o que a prospecção manda para FORA. */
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

/**
 * O idioma da conversa, dito AO MODELO. O prompt do agente da campanha é escrito
 * em português (é o texto do produto);
 */
export const IDIOMA_DA_CONVERSA: Record<Idioma, string> = {
  en: "English",
};
