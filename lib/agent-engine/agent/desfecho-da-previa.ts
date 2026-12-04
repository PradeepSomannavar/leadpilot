


export interface ImpedimentoDaPrevia {
  readonly code: string;
  readonly message: string;
}


export interface SinaisDaPrevia {

  readonly candidatos: number;

  readonly impedimentos: number;

  readonly saidaTruncada: boolean;

  readonly tetoDePassosAtingido: boolean;
}


export function tetoDePassosAtingido(p: {
  readonly passosUsados: number;
  readonly maxSteps: number;
  readonly finishReason: string | null | undefined;
}): boolean {
  return (
    p.maxSteps > 0 && p.passosUsados >= p.maxSteps && p.finishReason === 'tool-calls'
  );
}


export function previaPedeCorrecaoDoTurnoMudo(p: {
  readonly textoEscrito: string;
  readonly candidatos: number;
  readonly tentativasDeEnvio: number;
}): boolean {
  return (
    p.candidatos === 0 && p.tentativasDeEnvio === 0 && p.textoEscrito.trim() !== ''
  );
}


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
