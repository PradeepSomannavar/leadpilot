

export interface NumeroDisponivel {
  sessionId: string;

  folgaDoDia: number | null;

  podeAgora: boolean;

  ultimoEnvio: Date | null;
}

export interface EscolhaDoNumero {
  sessionId: string;
  motivo: "historico" | "folga";
}


export function escolherNumero(
  pool: readonly NumeroDisponivel[],
  numberOfHistory: string | null,
): EscolhaDoNumero | null {
  const available = pool.filter((n) => n.podeAgora);
  if (available.length === 0) return null;

  if (numberOfHistory) {
    const known = available.find((n) => n.sessionId === numberOfHistory);
    if (known) return { sessionId: known.sessionId, motivo: "historico" };
  }



  const sorted = [...available].sort((a, b) => {
    const fa = a.folgaDoDia ?? -1;
    const fb = b.folgaDoDia ?? -1;
    if (fa !== fb) return fb - fa;

    const ta = a.ultimoEnvio?.getTime() ?? 0;
    const tb = b.ultimoEnvio?.getTime() ?? 0;
    if (ta !== tb) return ta - tb;


    return a.sessionId.localeCompare(b.sessionId);
  });

  return { sessionId: sorted[0]!.sessionId, motivo: "folga" };
}


export function poolDaCampanha(
  primary: string,
  linked: readonly string[],
): string[] {
  return [...new Set([primary, ...linked])];
}
