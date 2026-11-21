import { PALAVRAS_DE_OPT_OUT, normalizarTexto } from "@/lib/opt-out/deteccao";

/** A SAÍDA, escrita na primeira mensagem fria. */

/** A palavra que a pessoa responde, por idioma. */
const PALAVRA_POR_IDIOMA: Record<string, string> = {
  pt: "PARAR",
  // Medido no próprio detector: em espanhol a palavra que as plantillas
  // aprovadas pedem é BAJA, e ela está no conjunto por causa disso.
  es: "BAJA",
  en: "STOP",
};

const TEXTO_POR_IDIOMA: Record<string, (palavra: string) => string> = {
  pt: (p) => `If you don't want to receive any more messages, reply ${p}.`,
  es: (p) => `If you don't want to receive any more messages, reply ${p}.`,
  en: (p) => `If you'd rather not receive these messages, reply ${p}.`,
};

function raiz(locale: string | null | undefined): string {
  const r = (locale ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  // Idioma desconhecido cai em português — o padrão do produto — em vez de
  // ficar sem rodapé. Não oferecer saída é o defeito que este módulo conserta.
  return r in TEXTO_POR_IDIOMA ? r : "pt";
}

/** A palavra de saída para este idioma, garantida como reconhecível. */
export function palavraDeSaida(locale?: string | null): string {
  const idioma = raiz(locale);
  const palavra = PALAVRA_POR_IDIOMA[idioma] ?? "PARAR";
  if (!PALAVRAS_DE_OPT_OUT.has(palavra.toLowerCase())) {
    throw new Error(
      `The opt-out word "${palavra}" isn't recognized by lib/opt-out/deteccao.ts. Offering an opt-out the detector doesn't understand makes the person ask to leave and keep receiving messages.`,
    );
  }
  return palavra;
}

/** O rodapé pronto, sem quebra de linha inicial. */
export function rodapeDeSaida(locale?: string | null): string {
  const idioma = raiz(locale);
  const monta = TEXTO_POR_IDIOMA[idioma] ?? TEXTO_POR_IDIOMA.pt!;
  return monta(palavraDeSaida(locale));
}

/**
 * O dono da campanha pode escrever a saída dele em `config.texto_da_saida`. O
 * que NÃO muda, e é a razão de este módulo existir:
 */

/**
 * Teto do texto próprio. 160 é o número do pedido: a saída é um parágrafo curto
 * no fim de uma abordagem fria, não um segundo argumento de venda — e ela entra …
 */
export const TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA = 160;

/** Por que o texto do dono não pode ser usado; `null` quando pode. */
export type ProblemaDoTextoDaSaida = "longo" | "link" | "sem_palavra";

/**
 * Link dentro da saída não passa. A saída existe para a pessoa ter como SAIR, não
 * para levar tráfego;
 */
const LINK_NO_TEXTO = /(?:https?:\/\/|www\.|\b[\w-]+\.(?:com|com\.br|net|org|io|app|link)\b)/iu;

/** A palavra aparece como palavra no texto (minúscula, sem acento — a régua do detector). */
function contemPalavra(texto: string, palavra: string): boolean {
  return new RegExp(`\\b${normalizarTexto(palavra)}\\b`, "u").test(normalizarTexto(texto));
}

/** O texto contém a palavra que ESTE idioma oferece (`palavraDeSaida`)? */
export function contemPalavraDeSaida(texto: string, locale?: string | null): boolean {
  return contemPalavra(texto, palavraDeSaida(locale));
}

/** O texto contém ALGUMA das palavras que a saída oferece — a régua de quem não sabe o idioma. */
export function contemAlgumaPalavraDeSaida(texto: string): boolean {
  return Object.values(PALAVRA_POR_IDIOMA).some((palavra) => contemPalavra(texto, palavra));
}

function problemaNoTexto(texto: string, temPalavra: boolean): ProblemaDoTextoDaSaida | null {
  if (texto.length > TAMANHO_MAXIMO_DO_TEXTO_DA_SAIDA) return "longo";
  if (LINK_NO_TEXTO.test(texto)) return "link";
  if (!temPalavra) return "sem_palavra";
  return null;
}

/**
 * O problema do texto do dono SEM olhar o idioma — a régua do schema, que valida
 * a configuração antes de saber de qual organização ela é (o locale mora em …
 */
export function problemaNoTextoDaSaida(
  texto: string | null | undefined,
): ProblemaDoTextoDaSaida | null {
  const proprio = (texto ?? "").trim();
  if (proprio === "") return null;
  return problemaNoTexto(proprio, contemAlgumaPalavraDeSaida(proprio));
}

/**
 * O problema do texto do dono NO IDIOMA da instalação. É esta a régua que a tela
 * e o servidor aplicam:
 */
export function problemaNoTextoDaSaidaNoIdioma(
  texto: string | null | undefined,
  locale?: string | null,
): ProblemaDoTextoDaSaida | null {
  const proprio = (texto ?? "").trim();
  if (proprio === "") return null;
  return problemaNoTexto(proprio, contemPalavraDeSaida(proprio, locale));
}

/**
 * O texto que ESTE envio leva: o do dono quando ele serve para este idioma, a
 * frase padrão em qualquer outro caso.
 */
export function textoDaSaidaEfetivo(
  configurado?: string | null,
  locale?: string | null,
): string {
  const proprio = (configurado ?? "").trim();
  if (proprio === "" || problemaNoTextoDaSaidaNoIdioma(proprio, locale) !== null) {
    return rodapeDeSaida(locale);
  }
  return proprio;
}

/** O corpo final da abordagem: o texto do modelo + a saída. */
export function comSaida(
  texto: string,
  locale?: string | null,
  textoDaCampanha?: string | null,
): string {
  const corpo = texto.trimEnd();
  if (temSaida(corpo, locale, textoDaCampanha)) return corpo;
  return `${corpo}\n\n${textoDaSaidaEfetivo(textoDaCampanha, locale)}`;
}

/** O texto já termina com a saída efetiva deste idioma (o mesmo critério do `comSaida`). */
export function temSaida(
  texto: string,
  locale?: string | null,
  textoDaCampanha?: string | null,
): boolean {
  return texto
    .trimEnd()
    .toLowerCase()
    .endsWith(textoDaSaidaEfetivo(textoDaCampanha, locale).toLowerCase());
}

/** O ledger também guarda rodapés padrão gravados antes da tradução. */
export function temSaidaGravada(
  texto: string,
  locale?: string | null,
  textoDaCampanha?: string | null,
): boolean {
  if (temSaida(texto, locale, textoDaCampanha)) return true;
  if (textoDaSaidaEfetivo(textoDaCampanha, locale) !== rodapeDeSaida(locale)) return false;

  const idioma = raiz(locale);
  const legado = idioma === "pt"
    ? "Se não quiser mais receber mensagens, responda PARAR."
    : idioma === "es"
      ? "Si no quieres recibir más mensajes, responde BAJA."
      : null;
  return legado !== null && texto.trimEnd().toLowerCase().endsWith(legado.toLowerCase());
}
