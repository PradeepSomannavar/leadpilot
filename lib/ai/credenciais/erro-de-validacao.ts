/**
 * Os códigos de `lib/ai/provider-validators.ts` são bons para o banco e para o
 * audit; para quem colou a chave e viu "auth_failed_401", não dizem nada.
 * Esta é a única tradução de código para frase — o card não conhece os códigos.
 *
 * As frases são chaves de `t()`: pt-BR aqui, espanhol em `lib/i18n/dicionario.ts`.
 */
import { PROVEDOR_DO_JEV } from "@/lib/ai/decisao/credencial";

export interface ErroDescrito {
  frase: string;
  /** Vale oferecer o link "pegar chave em…"? Só quando a chave em si é o problema. */
  chaveErrada: boolean;
  /**
   * Caso genérico (código sem tradução conhecida): a `frase` já embute o
   * código cru e por isso NÃO pode passar inteira por `t()` — só a parte fixa
   * "Falha na validação" é chave de tradução. O card usa esta flag para saber
   * qual dos dois caminhos tomar, em vez de inspecionar `frase` por prefixo
   * (um `.startsWith(...)` na JSX do card conta, para o guarda de i18n, como
   * literal renderizado fora de `t()`).
   */
  generico: boolean;
}

const REDE = "Couldn't reach the provider from this server. Revalidate later.";

/**
 * A recusa com o NOME de quem recusou, para a chave do Jev: "o provedor" não diz
 * nada a quem nunca ouviu falar da TypeSafe. Frases inteiras, e não o nome
 * encaixado numa frase comum, para cada idioma poder construí-las do seu jeito.
 */
const RECUSA_DA_TYPESAFE = {
  chave: "TypeSafe rejected the key. Check that you copied it in full or generate a new one.",
  chaveOuCredito: "TypeSafe rejected the key. Check that it's complete and that your TypeSafe account has credit.",
} as const;

/**
 * A mesma recusa nomeada, para a credencial da OpenRouter — que é a que o Jev
 * consome quando ele responde por lá (issue #2947). Dizer "a TypeSafe recusou" a
 * quem colou uma chave da OpenRouter mandaria a pessoa conferir a conta errada.
 */
const RECUSA_DA_OPENROUTER = {
  chave: "OpenRouter rejected the key. Check that you copied all of it or generate a new one.",
  chaveOuCredito: "OpenRouter rejected the key. Check that it's complete and that the OpenRouter account has credit.",
} as const;

/**
 * A recusa nomeada de um provedor: a frase da chave e a frase de chave-ou-crédito.
 * As frases de cada provedor têm literais diferentes, então o mapa é indexado por
 * esta forma comum — e não pelo tipo literal de uma das entradas.
 */
type RecusaDoProvedor = { chave: string; chaveOuCredito: string };

const RECUSA_POR_PROVEDOR: Readonly<Record<string, RecusaDoProvedor>> = {
  [PROVEDOR_DO_JEV]: RECUSA_DA_TYPESAFE,
  openrouter: RECUSA_DA_OPENROUTER,
};

export function descreverErroDeValidacao(codigo: string | null, provedor?: string): ErroDescrito {
  if (!codigo) return { frase: "", chaveErrada: false, generico: false };
  const recusa = provedor === undefined ? undefined : RECUSA_POR_PROVEDOR[provedor];

  if (codigo === "auth_failed_401") {
    return {
      frase: recusa
        ? recusa.chave
        : "The provider rejected the key. Check that you copied it in full or generate a new one.",
      chaveErrada: true,
      generico: false,
    };
  }

  // Provedor personalizado (#1642): o problema é o ENDEREÇO, não a chave —
  // dizer "confira a chave" mandaria quem opera procurar no lugar errado.
  if (codigo === "base_url_ausente" || codigo === "base_url_invalida") {
    return {
      frase:
        "The custom provider's address (base URL) is missing, or it doesn't start with http:// or https://. Edit the credential and enter the API address.",
      chaveErrada: false,
      generico: false,
    };
  }

  // A régua de destino (`motivoDaRecusaDeDestino`, decisão 22-d) recusou o
  // endereço antes de a chave sair. O problema é o ENDEREÇO, e cada código diz
  // o que fazer de um jeito diferente.
  if (codigo === "unsafe_url:dns_failed" || codigo === "unsafe_url:dns_empty") {
    return {
      frase: "This server couldn't find the address: the name doesn't resolve. Check the base URL.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (codigo === "unsafe_url:https_required") {
    return {
      frase: "In production, the address (base URL) needs to start with https://.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (codigo === "unsafe_url:redirect_not_followed") {
    return {
      frase:
        "This address responded with a redirect, and the CRM doesn't follow redirects on an address registered by the company. Enter the final API address.",
      chaveErrada: false,
      generico: false,
    };
  }
  if (codigo.startsWith("unsafe_url:")) {
    return {
      frase:
        "This address isn't accepted: an address registered by the company can't point to the server's internal network (localhost, a private IP, or an internal service).",
      chaveErrada: false,
      generico: false,
    };
  }

  if (codigo === "provider_status_404") {
    return {
      frase:
        "This address didn't respond at /models. Check the base URL: it should point to the root of an OpenAI-compatible API.",
      chaveErrada: false,
      generico: false,
    };
  }

  if (codigo === "provider_status_429") {
    return {
      frase: "The provider rate-limited this key. Try again in a few minutes.",
      chaveErrada: false,
      generico: false,
    };
  }

  // Outro 4xx (402 e afins): o provedor recusou, e o motivo mais comum fora a
  // chave errada é a conta sem crédito. Afirmar só um dos dois seria chute; o
  // código cru na tela ("provider_status_402") não diz nada a ninguém.
  if (/^provider_status_4\d\d$/.test(codigo)) {
    return {
      frase: recusa
        ? recusa.chaveOuCredito
        : "The provider rejected the key. Check that it's complete and that the account with the provider has credit.",
      chaveErrada: true,
      generico: false,
    };
  }

  if (/^provider_status_5\d\d$/.test(codigo)) {
    return {
      frase: "The provider is down. The key might be fine; revalidate later.",
      chaveErrada: false,
      generico: false,
    };
  }

  if (
    codigo === "AbortError" ||
    codigo === "TimeoutError" ||
    codigo === "network_error" ||
    // `fetch` do Node lança `TypeError` para falha de rede/DNS (undici não usa
    // um nome próprio aqui) — sem isto, um self-host com firewall de saída
    // restrito via um "Falha na validação (TypeError)." cru, achado rodando a
    // spec de verdade contra o provedor real (não reproduz com mock).
    codigo === "TypeError"
  ) {
    return { frase: REDE, chaveErrada: false, generico: false };
  }

  return { frase: `Falha na validação (${codigo}).`, chaveErrada: false, generico: true };
}
