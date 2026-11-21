/** A MÍDIA DO ENCAMINHAMENTO — de ONDE ela sai para poder ser reenviada (#2835). */
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import { createAdminClient } from "@/lib/supabase/admin";

/** O bucket em que vivem a mídia da conversa e a do catálogo. */
export const BUCKET_DA_MIDIA = "whatsapp-media";

/** O que o encaminhamento precisa saber da origem para resolver a mídia. */
export interface MidiaDaOrigem {
  organization_id: string;
  conversation_id: string;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
}

/** O desfecho da resolução da mídia. */
export type MidiaParaEncaminhar =
  /** Objeto nosso, já copiado para a pasta do destino. */
  | { tipo: "copia"; media_storage_path: string; media_mime: string | null }
  /** URL externa que passa na guarda anti-SSRF do envio. */
  | { tipo: "externa"; media_url: string; media_mime: string | null }
  /** A mídia chegou e ainda não está no nosso Storage: tente de novo. */
  | { tipo: "aguardando" }
  /** Objeto nosso que não copiou: Storage indisponível ou objeto ausente. */
  | { tipo: "falhou" }
  /**
   * Objeto fora da pasta da conversa de origem — a proposta em PDF, que mora no
   * bucket `propostas` (`{org}/{proposta}.pdf`). Nunca vai poder ser copiado,
   * então a recusa não pode dizer "tente de novo".
   */
  | { tipo: "fora_da_conversa" }
  | { tipo: "sem_midia" };

/** Copia um objeto dentro do bucket da mídia. `true` = o arquivo está no destino. */
export type CopiarObjeto = (origem: string, destino: string) => Promise<boolean>;

/**
 * A cópia por service role: a pasta de destino é de OUTRA conversa e o cliente
 * do request não tem por que poder escrever nela (nem o path sai do request).
 */
export function copiarObjetoNoStorage(): CopiarObjeto {
  return async (origem, destino) => {
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DA_MIDIA)
      .copy(origem, destino);
    if (!error) return true;
    // Já copiado antes: o arquivo que precisamos está lá — é o desfecho de quem
    // encaminha a mesma mensagem duas vezes.
    if (
      /already exists/i.test(error.message) ||
      (error as { statusCode?: string }).statusCode === "409"
    ) {
      return true;
    }
    return false;
  };
}

/** Resolve a mídia da mensagem de origem para o destino escolhido. */
export async function resolverMidiaDoEncaminhamento(
  origem: MidiaDaOrigem,
  conversationIdDestino: string,
  copiar: CopiarObjeto = copiarObjetoNoStorage(),
): Promise<MidiaParaEncaminhar> {
  if (origem.media_storage_path) {
    // Só caminho desta organização E desta conversa: um path de fora copiaria o
    // arquivo de outro cliente para dentro desta conversa.
    if (!isMediaPathOwnedBy(origem.media_storage_path, origem.organization_id, origem.conversation_id)) {
      return { tipo: "fora_da_conversa" };
    }
    const nome = origem.media_storage_path.split("/").pop() ?? "";
    if (!nome) return { tipo: "falhou" };
    const destino = `${origem.organization_id}/${conversationIdDestino}/${nome}`;
    const copiou = await copiar(origem.media_storage_path, destino);
    if (!copiou) return { tipo: "falhou" };
    return { tipo: "copia", media_storage_path: destino, media_mime: origem.media_mime };
  }

  if (origem.media_url) {
    try {
      // A MESMA guarda que o envio aplica: a decisão de hoje é a do envio, e
      // amanhã muda junto com ele.
      await assertUrlDeMidiaSegura(origem.media_url);
    } catch {
      return { tipo: "aguardando" };
    }
    return { tipo: "externa", media_url: origem.media_url, media_mime: origem.media_mime };
  }

  return { tipo: "sem_midia" };
}
