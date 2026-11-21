/** A RÉGUA DA RESPOSTA RÁPIDA (#3009) — o que ela é, e o que ela pode levar. */
import { ehMidiaDeAudio, type MidiaDeTemplate } from "@/lib/templates/midias";

/** Os três conteúdos que uma resposta rápida pode levar. */
export const CONTEUDOS_DE_RESPOSTA_RAPIDA = ["texto", "imagem", "audio"] as const;
export type ConteudoDeRespostaRapida = (typeof CONTEUDOS_DE_RESPOSTA_RAPIDA)[number];

/**
 * Os sete tipos — o conjunto que a #3009 enumera, na ORDEM canônica
 * (texto, imagem, áudio) e sempre nessa ordem no nome.
 */
export const TIPOS_DE_RESPOSTA_RAPIDA = [
  "texto",
  "imagem",
  "audio",
  "texto+imagem",
  "texto+audio",
  "imagem+audio",
  "texto+imagem+audio",
] as const;
export type TipoDeRespostaRapida = (typeof TIPOS_DE_RESPOSTA_RAPIDA)[number];

/** O que a régua precisa saber — CONTAGENS, não a linha crua. */
export interface ConteudoDaRespostaRapida {
  texto?: string | null;
  imagens: number;
  audios: number;
}

/** A leitura: ou o TIPO, ou o motivo de não haver resposta rápida ali. */
export type LeituraDeRespostaRapida =
  | {
      ok: true;
      tipo: TipoDeRespostaRapida;
      conteudos: readonly ConteudoDeRespostaRapida[];
      /** O texto como está (vazio quando a resposta é só mídia). */
      texto: string;
      imagens: number;
      audios: number;
    }
  | { ok: false; motivo: string };

/**
 * Os dois motivos de recusa. Exportados como CONSTANTE para que a tela não
 * reescreva a frase:
 */
export const MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO =
  "The quick reply has no content: write a text, choose an image or an audio.";
export const MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS =
  "A quick reply carries at most one audio. The rest goes as text or image.";

/** O tipo a partir das contagens. `null` = nenhum conteúdo. */
function tipoDosConteudos(
  temTexto: boolean,
  imagens: number,
  audios: number,
): TipoDeRespostaRapida | null {
  if (temTexto) {
    if (imagens > 0) return audios > 0 ? "texto+imagem+audio" : "texto+imagem";
    return audios > 0 ? "texto+audio" : "texto";
  }
  if (imagens > 0) return audios > 0 ? "imagem+audio" : "imagem";
  return audios > 0 ? "audio" : null;
}

/** A RÉGUA. Duas recusas, e as duas são de CONTEÚDO — não de formato: */
export function lerRespostaRapida(conteudo: ConteudoDaRespostaRapida): LeituraDeRespostaRapida {
  const texto = conteudo.texto ?? "";
  const imagens = Math.max(0, conteudo.imagens);
  const audios = Math.max(0, conteudo.audios);
  const temTexto = texto.trim() !== "";
  const tipo = tipoDosConteudos(temTexto, imagens, audios);

  if (tipo === null) return { ok: false, motivo: MOTIVO_RESPOSTA_RAPIDA_SEM_CONTEUDO };
  if (audios > 1) return { ok: false, motivo: MOTIVO_RESPOSTA_RAPIDA_AUDIOS_DEMAIS };

  const conteudos: ConteudoDeRespostaRapida[] = [];
  if (temTexto) conteudos.push("texto");
  if (imagens > 0) conteudos.push("imagem");
  if (audios > 0) conteudos.push("audio");

  return { ok: true, tipo, conteudos, texto, imagens, audios };
}

/** A leitura de uma resposta rápida JÁ GRAVADA (linha de `message_templates`). */
export function conteudoDaRespostaRapida(recurso: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): ConteudoDaRespostaRapida {
  const midias = recurso.midias ?? [];
  const audios = midias.filter(ehMidiaDeAudio).length;
  return {
    texto: recurso.body ?? "",
    imagens: midias.length - audios,
    audios,
  };
}

/** O atalho que a barra e o envio usam: a régua aplicada a uma linha gravada. */
export function lerRespostaRapidaGravada(recurso: {
  body?: string | null;
  midias?: readonly MidiaDeTemplate[] | null;
}): LeituraDeRespostaRapida {
  return lerRespostaRapida(conteudoDaRespostaRapida(recurso));
}
