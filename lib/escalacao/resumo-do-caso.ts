/** O RESUMO DO CASO — escrito a partir da CONVERSA, não da última fala da IA. */

/** O que o resumo precisa de cada mensagem — estrutural, sem arrastar o tipo do contexto. */
export interface MensagemParaResumo {
  direction: string;
  body: string;
}

/** Quantas mensagens entram por padrão. Curto de propósito (ver o cabeçalho). */
export const MENSAGENS_NO_RESUMO = 6;

/** Teto de cada fala, em caracteres. */
export const TETO_DA_FALA_NO_RESUMO = 160;

/**
 * Teto da ÚLTIMA fala do cliente na CABEÇA do resumo (#3816). Menor que o das
 * falas do extrato de propósito:
 */
export const TETO_DA_ULTIMA_FALA = 70;

/** Rótulo do lado na conversa. `direction` é `inbound` (cliente) / `outbound` (nós). */
function rotulo(direction: string): string {
  return direction === "inbound" ? "Client" : "Support";
}

/**
 * Uma fala pronta para o resumo: rótulo, corpo sem quebras de linha, cortado no
 * teto.
 */
function linha(mensagem: MensagemParaResumo): string | null {
  const texto = mensagem.body.replace(/\s+/g, " ").trim();
  if (texto === "") return null;
  const cortado =
    texto.length > TETO_DA_FALA_NO_RESUMO
      ? `${texto.slice(0, TETO_DA_FALA_NO_RESUMO - 1).trimEnd()}…`
      : texto;
  return `${rotulo(mensagem.direction)}: ${cortado}`;
}

/** Monta o resumo do caso. */
export function montarResumoDoCaso(
  mensagens: readonly MensagemParaResumo[],
  motivo: string | null = null,
  limite: number = MENSAGENS_NO_RESUMO,
): string {
  const janela = mensagens.slice(-Math.max(1, limite));
  const falas = janela.map(linha).filter((l): l is string => l !== null);
  const razao = (motivo ?? "").replace(/\s+/g, " ").trim();
  const ultimaDoCliente = [...mensagens]
    .reverse()
    .find((m) => m.direction === "inbound" && m.body.replace(/\s+/g, " ").trim() !== "");
  const cabeca: string[] = [];
  if (ultimaDoCliente !== undefined) {
    const texto = ultimaDoCliente.body.replace(/\s+/g, " ").trim();
    const cortado =
      texto.length > TETO_DA_ULTIMA_FALA
        ? `${texto.slice(0, TETO_DA_ULTIMA_FALA - 1).trimEnd()}…`
        : texto;
    cabeca.push(`Customer's last message: ${cortado}`);
  }
  if (razao !== "") cabeca.push(`Reason: ${razao}`);
  if (falas.length === 0) return cabeca.join("\n");
  return cabeca.length === 0 ? falas.join("\n") : `${cabeca.join("\n")}\n\n${falas.join("\n")}`;
}
