/** O TÍTULO DA ABA DAS TELAS DE ACESSO, no idioma do visitante. */
import type { Metadata } from "next";

import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { createClient } from "@/lib/supabase/server";

async function idiomaDaTelaPublica() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return idiomaDoVisitante((user?.user_metadata?.locale as string | undefined) ?? null);
}

export async function tituloDaTelaPublica(titulo: (t: (texto: string) => string) => string): Promise<Metadata> {
  const idioma = await idiomaDaTelaPublica();
  return { title: titulo((texto) => traduzir(texto, idioma)) };
}
