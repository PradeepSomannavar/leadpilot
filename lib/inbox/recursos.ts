/**
 * Recursos pré-prontos do atendimento (#2833) — o modelo de TEXTO, de IMAGEM ou
 * de ÁUDIO que o operador escolhe num clique dentro do Inbox.
 */
import { type MidiaDeTemplate } from "@/lib/templates/midias";

/**
 * O subconjunto de `message_templates` que o compositor precisa conhecer — e o
 * contrato que a barra de recursos e o slash-menu COMPARTILHAM:
 */
export interface Recurso {
  id: string;
  title: string;
  body: string;
  midias?: readonly MidiaDeTemplate[] | null;
  /** A MARCAÇÃO "Mostrar na barra do Inbox" (#3282) — `message_templates.mostrar_na_barra`. */
  mostrar_na_barra?: boolean | null;
  /** O GRUPO do recurso (#3245) — `message_templates.grupo_id`. */
  grupo_id?: string | null;
}

/** OS RECURSOS QUE A BARRA DO INBOX MOSTRA (#3282). */
export function recursosDaBarra(recursos: readonly Recurso[]): Recurso[] {
  return recursos.filter((recurso) => recurso.mostrar_na_barra !== false);
}
