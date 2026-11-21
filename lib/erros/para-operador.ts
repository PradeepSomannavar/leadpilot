/** O TRADUTOR ÚNICO DO ERRO DE BANCO PARA A FRASE DO OPERADOR (#3747). */
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";

/** O pedaço de erro do Supabase/Postgrest que este mapeador lê. */
export interface ErroDoBanco {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

/**
 * As frases, por CHAVE do dicionário. A ordem aqui é a ordem de precedência em
 * `mensagemParaOperador`: constraint nomeada vence código genérico.
 */
export const FRASES = {
  /** Reaproveitada: já existia no dicionário para o mesmo desfecho. */
  generica: "Couldn't save. Try again.",
  sem_permissao: "Your account doesn't have permission to save this setting.",
  repetido: "A record with this data already exists.",
  referencia: "The referenced record no longer exists. Refresh the page.",
  obrigatorio: "A required field is missing. Fill it in and save again.",
  valor_invalido: "One of the values sent isn't accepted by the server.",
  espera: "Saving took longer than expected and nothing was saved. Try again.",
  cor_da_marca: "The brand color must be a six-digit hexadecimal, like #1a2b3c.",
  caminho_do_logo: "The logo path isn't accepted. Upload the image again.",
  sessao: "Your session expired. Sign in again.",
  mfa: "Confirm two-step verification.",
} as const;

export type FraseDoOperador = (typeof FRASES)[keyof typeof FRASES];

/** CONSTRAINT → frase. A busca é por `if` encadeado, e NÃO por tabela indexada: */
function porConstraint(texto: string, idioma: Idioma): string | null {
  if (texto.includes("platform_branding_accent_hex")) return traduzir(FRASES.cor_da_marca, idioma);
  if (texto.includes("platform_branding_accent_dark_hex")) {
    return traduzir(FRASES.cor_da_marca, idioma);
  }
  if (texto.includes("platform_branding_logo_path")) {
    return traduzir(FRASES.caminho_do_logo, idioma);
  }
  if (texto.includes("platform_branding_logo_dark_path")) {
    return traduzir(FRASES.caminho_do_logo, idioma);
  }
  if (texto.includes("platform_branding_favicon_path")) {
    return traduzir(FRASES.caminho_do_logo, idioma);
  }
  return null;
}

/** SQLSTATE → frase. Os códigos são os que chegam de verdade nestas escritas: */
function porCodigo(code: string | null | undefined, idioma: Idioma): string | null {
  switch (code) {
    case "42501":
      return traduzir(FRASES.sem_permissao, idioma);
    case "23505":
      return traduzir(FRASES.repetido, idioma);
    case "23503":
      return traduzir(FRASES.referencia, idioma);
    case "23502":
      return traduzir(FRASES.obrigatorio, idioma);
    case "23514":
      return traduzir(FRASES.valor_invalido, idioma);
    case "22P02":
      return traduzir(FRASES.valor_invalido, idioma);
    case "55P03":
    case "40001":
    case "40P01":
      return traduzir(FRASES.espera, idioma);
    default:
      return null;
  }
}

/** O `auth.updateUser` devolve erro de sessão sem `code`; o texto é que denuncia. */
function pareceSessaoExpirada(erro: ErroDoBanco): boolean {
  const texto = erro.message ?? "";
  return /jwt expired|invalid (jwt|claim)|session (not found|missing)|refresh.?token/i.test(texto);
}

/** A frase do operador para um erro de banco, já no idioma de quem chamou. */
export function mensagemParaOperador(erro: ErroDoBanco | null | undefined, idioma: Idioma = "en"): string {
  const e = erro ?? {};
  const texto = e.message ?? "";

  // A constraint nomeada vence o código: `23514` é o mesmo SQLSTATE para a cor
  // da marca e para o caminho do logo, e quem errou a cor precisa da frase da …
  const porRegra = porConstraint(texto, idioma);
  if (porRegra) return porRegra;

  // `mfa_required` sobe como `42501` com o nome da exigência no texto (mesmo
  // contrato das RPCs `fn_definir_*`);
  if (texto.includes("mfa_required")) return traduzir(FRASES.mfa, idioma);

  if (pareceSessaoExpirada(e)) return traduzir(FRASES.sessao, idioma);

  const porSqlstate = porCodigo(e.code, idioma);
  if (porSqlstate) return porSqlstate;

  return traduzir(FRASES.generica, idioma);
}

export interface OpcoesDaResposta {
  /**
   * O que ficou no log. Escrito como constante de módulo no chamador: é a única
   * pista de qual action falhou quando o toast já não carrega o texto do banco.
   */
  contexto: string;
  idioma?: Idioma;
  /** Campos de contexto que já eram logados antes (id da organização, tabela…). */
  campos?: Record<string, unknown>;
}

/** A resposta da action: registra o cru no log e devolve a frase do operador. */
export function respostaParaOperador(
  erro: ErroDoBanco | null | undefined,
  opcoes: OpcoesDaResposta,
): { ok: false; error: string } {
  // O cru INTEIRO mora aqui. `detail` carrega a mensagem do Postgres (com
  // constraint e relação) e é o que alguém usa para agir; o toast não.
  logger.error(opcoes.contexto, {
    ...(opcoes.campos ?? {}),
    code: erro?.code ?? null,
    detail: erro?.message ?? null,
    hint: erro?.hint ?? null,
  });
  return { ok: false, error: mensagemParaOperador(erro, opcoes.idioma ?? "en") };
}
