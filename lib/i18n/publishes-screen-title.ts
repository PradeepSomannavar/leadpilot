
import type { Metadata } from "next";

import { translate } from "@/lib/i18n/dicionario";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";
import { createClient } from "@/lib/supabase/server";

async function languageFromScreenPublic() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return visitorLanguage((user?.user_metadata?.locale as string | undefined) ?? null);
}

export async function publicPageTitle(titleLocal: (t: (text: string) => string) => string): Promise<Metadata> {
  const language = await languageFromScreenPublic();
  return { title: titleLocal((textLocal) => translate(textLocal, language)) };
}
