/** O TEXTO QUE O MODELO ESCREVEU A PARTIR DO QUE O LEAD DISSE — LIMPO ANTES DE SAIR. */

/**
 * Os tetos por campo — os mesmos que o schema de `openHumanCaseInputSchema`
 * aceita na entrada, encurtados para caber numa mensagem que se lê no celular.
 */
export const TETOS_DO_TEXTO_DO_LEAD = {
  title: 90,
  summary: 160,
  blocker: 160,
} as const;

/** `http(s)://…` até o primeiro espaço. */
const URL_COM_ESQUEMA = /\bhttps?:\/\/\S+/gi;
/** `www.alguma.coisa…` — o mesmo alvo sem o esquema. */
const URL_COM_WWW = /\bwww\.\S+/gi;
/**
 * Domínio nu (`banco.example.com/paga`). O último rótulo tem de ser
 * ALFABÉTICO com 2+ letras:
 */
const DOMINIO_NU = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?/gi;
/**
 * Corrida de dígitos com pontuação de telefone/CPF. O filtro final é a CONTAGEM
 * de dígitos (≥ 8), feita no `replace` — um regex que tentasse contar sozinho …
 */
const CORRIDA_DE_DIGITOS = /\+?\d[\d().\-\s]{5,}\d/g;
/** Os marcadores de formatação do WhatsApp. */
const MARCADORES = /[*_~`]/g;
/**
 * Controles C0/C1 e os dois separadores Unicode de linha. `\u2028`/`\u2029`
 * estão fora de `\p{Cc}` — eles são `Zl`/`Zp` — e é justamente por isso que …
 */
const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function contaDigitos(trecho: string): number {
  let n = 0;
  for (const c of trecho) if (c >= "0" && c <= "9") n += 1;
  return n;
}

/** SÓ a retirada de URL — sem truncar e sem mexer no resto. */
export function semUrls(texto: string): string {
  return texto.replace(URL_COM_ESQUEMA, " ").replace(URL_COM_WWW, " ").replace(DOMINIO_NU, " ");
}

/** Limpa e trunca. `null` quando nada sobrevive — nunca string vazia. */
export function sanitizarTextoDoLead(
  bruto: string | null | undefined,
  max: number,
): string | null {
  if (typeof bruto !== "string") return null;

  const limpo = semUrls(bruto)
    .replace(CORRIDA_DE_DIGITOS, (trecho) => (contaDigitos(trecho) >= 8 ? " " : trecho))
    .replace(MARCADORES, "")
    .replace(CONTROLES, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (limpo === "") return null;

  const chars = [...limpo];
  if (chars.length <= max) return limpo;
  // O `…` ocupa um caractere do orçamento: o resultado NUNCA passa do teto, que
  // é o que a coluna e a mensagem esperam.
  return chars.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…";
}
