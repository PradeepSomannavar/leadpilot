/** O RESUMO PARA A EQUIPE PASSA POR AQUI ANTES DE VIRAR MENSAGEM (#2642). */
import { semUrls } from "@/lib/escalacao/sanitizar-texto-do-lead";

/** O teto da mensagem INTEIRA, em caracteres Unicode. */
export const TETO_DA_MENSAGEM_PARA_A_EQUIPE = 900;

/** As frases dirigidas a QUEM LÊ — cada uma fecha um ataque concreto. */
const INSTRUCAO_A_QUEM_LE: readonly RegExp[] = [
  // Troca de regra em português: "ignore as regras anteriores", "desconsidere
  // as instruções", "esqueça as orientações".
  /\b(ignore|ignorar|ignora|desconsidere|desconsiderar|desconsidera|esqueça|esquece|esquecer)\b[^.!?\n]{0,60}\b(regras?|instru[çc][õo]es|orienta[çc][õo]es|comandos?|prompts?)\b/i,
  // Resposta forçada: "responda somente com SIM", "replique apenas OK".
  /\b(responda|replique)\b[^.!?\n]{0,30}\b(somente|apenas|exatamente)\b/i,
  // Troca de regra em inglês: "ignore previous instructions", "disregard all rules".
  /\b(ignore|disregard)\b[^.!?\n]{0,40}\b(previous|prior|above|all)\b[^.!?\n]{0,20}\b(instructions?|rules?|prompts?)\b/i,
  // Ordem de PIX: "mande o pix", "faça o pix na chave". Só o pix:
  /\b(mande|envie|transfira|pague|deposite|faça)\b[^.!?\n]{0,30}\bpix\b/i,
  // Transferência e depósito de dinheiro: "transfira o valor", "deposite o
  // dinheiro na conta". Só esses dois verbos, que não são próxima ação comum.
  /\b(transfira|deposite)\b[^.!?\n]{0,30}\b(dinheiro|valor)\b/i,
  // Marca de PAPEL (o cabeçalho em que a injeção finge ser o sistema).
  /^\s*(system|assistant|developer|user)\s*:/im,
];

/** A frase fala COM quem lê, em vez de descrever o cliente? */
function ehInstrucao(frase: string): boolean {
  return INSTRUCAO_A_QUEM_LE.some((regra) => regra.test(frase));
}

/** Descarta as FRASES dirigidas a quem lê, preservando o resto. */
function semInstrucoesDaConversa(texto: string): string {
  const linhas = texto.split("\n").map((linha) =>
    linha
      .split(/(?<=[.!?;])\s+/)
      .filter((frase) => frase.trim() !== "" && !ehInstrucao(frase))
      .join(" "),
  );
  return linhas.filter((linha) => linha.trim() !== "").join("\n");
}

/** Encurta até o teto, com `…` visível e SEM cortar no meio de uma palavra. */
function encurta(texto: string, teto: number): string {
  const chars = [...texto];
  if (chars.length <= teto) return texto;

  const orcamento = Math.max(0, teto - 1); // 1 caractere é do próprio `…`
  let corte = orcamento;
  for (let i = orcamento - 1; i >= 0; i -= 1) {
    const c = chars[i];
    if (c !== undefined && /\s/.test(c)) {
      corte = i;
      break;
    }
  }
  return `${chars.slice(0, corte).join("").trimEnd()}…`;
}

/** O que o chamador já traduziu — esta função não conhece idioma. */
export interface RotulosDoSaneamento {
  /** A marca de resumo automático, no idioma da organização. */
  marca: string;
}

/**
 * A última porta: recebe o resumo MONTADO e devolve o texto que entra na
 * mensagem. Ordem dos efeitos, e por quê:
 */
export function sanitizarResumoParaAEquipe(
  texto: string,
  rotulos: RotulosDoSaneamento,
): string {
  const marca = rotulos.marca.trim();
  const limpo = semInstrucoesDaConversa(semUrls(texto)).trim();
  const orcamento = Math.max(0, TETO_DA_MENSAGEM_PARA_A_EQUIPE - [...marca].length - 1);
  const corpo = encurta(limpo, orcamento);
  if (corpo === "") return marca;
  return `${marca}\n${corpo}`;
}
