/** Qual número o transporte está mesmo atendendo nesta conexão. */

/** O estado em que o `me` do transporte descreve o aparelho de verdade. */
const STATUS_EM_QUE_O_NUMERO_VALE = "WORKING";

export function numeroObservadoDaSessao(input: {
  /** JID como o transporte devolve: `5511999998888@c.us`. */
  jid: string | null | undefined;
  /** Status lido AGORA, não o que estava no banco. */
  statusAoVivo: string | null | undefined;
  /** O que já está gravado — devolvido de volta quando não há observação boa. */
  gravado: string | null;
}): string | null {
  if (!input.jid) return input.gravado;
  if ((input.statusAoVivo ?? "").toUpperCase() !== STATUS_EM_QUE_O_NUMERO_VALE) {
    return input.gravado;
  }
  const numero = input.jid.replace(/@.*/, "").trim();
  // JID sem parte local (`@c.us`) não descreve aparelho nenhum: manter o que
  // está gravado é melhor que apagar o único dado que a tela tinha.
  return numero || input.gravado;
}
