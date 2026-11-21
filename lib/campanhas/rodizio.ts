/** O RODÍZIO — por qual número esta pessoa vai ser falada. */

export interface NumeroDisponivel {
  sessionId: string;
  /** Quantos envios ainda cabem hoje neste número. `null` = sem teto conhecido. */
  folgaDoDia: number | null;
  /** O motor de pacing deixa enviar AGORA por este número? */
  podeAgora: boolean;
  /** Último envio por este número, de qualquer origem. `null` = nunca. */
  ultimoEnvio: Date | null;
}

export interface EscolhaDoNumero {
  sessionId: string;
  motivo: "historico" | "folga";
}

/** Escolhe o número. `null` = nenhum pode agora (espera, não erro). */
export function escolherNumero(
  pool: readonly NumeroDisponivel[],
  numeroDoHistorico: string | null,
): EscolhaDoNumero | null {
  const disponiveis = pool.filter((n) => n.podeAgora);
  if (disponiveis.length === 0) return null;

  if (numeroDoHistorico) {
    const conhecido = disponiveis.find((n) => n.sessionId === numeroDoHistorico);
    if (conhecido) return { sessionId: conhecido.sessionId, motivo: "historico" };
  }

  // Sem teto conhecido significa "não sei", e não "infinito": tratar como
  // infinito faria o número sem configuração ganhar sempre, concentrando nele …
  const ordenados = [...disponiveis].sort((a, b) => {
    const fa = a.folgaDoDia ?? -1;
    const fb = b.folgaDoDia ?? -1;
    if (fa !== fb) return fb - fa;
    // Empate na folga: quem está parado há mais tempo. Nunca enviou vence.
    const ta = a.ultimoEnvio?.getTime() ?? 0;
    const tb = b.ultimoEnvio?.getTime() ?? 0;
    if (ta !== tb) return ta - tb;
    // Último critério, estável: a ordem do id. Sem ele, dois números idênticos
    // alternariam conforme o humor do sort, e o teste não teria o que prender.
    return a.sessionId.localeCompare(b.sessionId);
  });

  return { sessionId: ordenados[0]!.sessionId, motivo: "folga" };
}

/** O pool efetivo: o número principal da campanha mais os vinculados, sem repetir. */
export function poolDaCampanha(
  principal: string,
  vinculados: readonly string[],
): string[] {
  return [...new Set([principal, ...vinculados])];
}
