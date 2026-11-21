/** DESFECHO DA PRÉVIA — por que a "Sugerir resposta" terminou sem candidato. */

/** O impedimento que a prévia grava — mesma forma dos demais (`preview.ts`). */
export interface ImpedimentoDaPrevia {
  readonly code: string;
  readonly message: string;
}

/** Os sinais que o fim da prévia precisa olhar, todos já medidos no turno. */
export interface SinaisDaPrevia {
  /** Quantas respostas foram ACEITAS pela cadeia neste turno. */
  readonly candidatos: number;
  /** Quantos impedimentos a cadeia já registrou (veto, mídia, ferramenta). */
  readonly impedimentos: number;
  /** `finish_reason = 'length'`: o modelo cortou no teto de tokens de saída. */
  readonly saidaTruncada: boolean;
  /** `max_steps` esgotado no laço de ferramentas, sem resposta proposta. */
  readonly tetoDePassosAtingido: boolean;
}

/** O teto de passos foi o que parou o turno? */
export function tetoDePassosAtingido(p: {
  readonly passosUsados: number;
  readonly maxSteps: number;
  readonly finishReason: string | null | undefined;
}): boolean {
  return (
    p.maxSteps > 0 && p.passosUsados >= p.maxSteps && p.finishReason === 'tool-calls'
  );
}

/** A prévia do RASCUNHO pede a correção do turno mudo? */
export function previaPedeCorrecaoDoTurnoMudo(p: {
  readonly textoEscrito: string;
  readonly candidatos: number;
  readonly tentativasDeEnvio: number;
}): boolean {
  return (
    p.candidatos === 0 && p.tentativasDeEnvio === 0 && p.textoEscrito.trim() !== ''
  );
}

/**
 * Por que a prévia terminou sem candidato — `null` quando não terminou sem
 * candidato (há resposta aceita) ou quando já existe um impedimento que explica …
 */
export function desfechoSemCandidato(s: SinaisDaPrevia): ImpedimentoDaPrevia | null {
  if (s.candidatos > 0 || s.impedimentos > 0) return null;
  if (s.saidaTruncada)
    return {
      code: 'output_truncated',
      message:
        'Generating the suggestion was cut off at the reply length limit and stopped before proposing anything. Nothing was sent to the customer. Generate it again; if it repeats, reduce what the agent needs to write at once or raise the provider\'s output token cap.',
    };
  if (s.tetoDePassosAtingido)
    return {
      code: 'max_steps_exhausted',
      message:
        'The agent used up the configured step cap on lookups and finished without proposing a reply. Nothing was sent. Generate it again; if it repeats, raise "Actions per conversation" on the agent or reduce what it needs to look up before replying.',
    };
  return {
    code: 'no_candidate',
    message:
      "The agent decided not to reply: it finished without proposing a reply and without any obstacle in the way.",
  };
}
