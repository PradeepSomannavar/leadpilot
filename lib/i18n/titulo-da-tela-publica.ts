
import type { Metadata } from "next";

import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { createClient } from "@/lib/supabase/server";

async function languageFromScreenPublic() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return idiomaDoVisitante((user?.user_metadata?.locale as string | undefined) ?? null);
}

export async function tituloDaTelaPublica(titleLocal: (t: (text: string) => string) => string): Promise<Metadata> {
  const language = await languageFromScreenPublic();
  return { title: titleLocal((textLocal) => traduzir(textLocal, language)) };
}
