
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import { createAdminClient } from "@/lib/supabase/admin";


export const BUCKET_DA_MIDIA = "whatsapp-media";


export interface MidiaDaOrigem {
  organization_id: string;
  conversation_id: string;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
}


export type MidiaParaEncaminhar =

  | { tipo: "copia"; media_storage_path: string; media_mime: string | null }
  /** URL externa que passa na guarda anti-SSRF do envio. */
  | { tipo: "externa"; media_url: string; media_mime: string | null }

  | { tipo: "aguardando" }

  | { tipo: "falhou" }

  | { tipo: "fora_da_conversa" }
  | { tipo: "sem_midia" };


export type CopiarObjeto = (source: string, destination: string) => Promise<boolean>;


export function copiarObjetoNoStorage(): CopiarObjeto {
  return async (source, destination) => {
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DA_MIDIA)
      .copy(source, destination);
    if (!error) return true;


    if (
      /already exists/i.test(error.message) ||
      (error as { statusCode?: string }).statusCode === "409"
    ) {
      return true;
    }
    return false;
  };
}


export async function resolverMidiaDoEncaminhamento(
  source: MidiaDaOrigem,
  conversationIdDestination: string,
  copy: CopiarObjeto = copiarObjetoNoStorage(),
): Promise<MidiaParaEncaminhar> {
  if (source.media_storage_path) {


    if (!isMediaPathOwnedBy(source.media_storage_path, source.organization_id, source.conversation_id)) {
      return { tipo: "fora_da_conversa" };
    }
    const name = source.media_storage_path.split("/").pop() ?? "";
    if (!name) return { tipo: "falhou" };
    const destination = `${source.organization_id}/${conversationIdDestination}/${name}`;
    const copied = await copy(source.media_storage_path, destination);
    if (!copied) return { tipo: "falhou" };
    return { tipo: "copia", media_storage_path: destination, media_mime: source.media_mime };
  }

  if (source.media_url) {
    try {


      await assertUrlDeMidiaSegura(source.media_url);
    } catch {
      return { tipo: "aguardando" };
    }
    return { tipo: "externa", media_url: source.media_url, media_mime: source.media_mime };
  }

  return { tipo: "sem_midia" };
}
