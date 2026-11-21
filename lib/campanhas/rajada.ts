/** O ENVIO RÁPIDO DE UMA CAMPANHA: a rodada manda em RAJADA (migration 0711). */

export const RAJADA = {
  /** Envios em voo ao mesmo tempo. */
  concorrencia: 4,
  /** Intervalo mínimo entre INÍCIOS de envio: 6 por segundo, 360 por minuto. */
  intervaloEntreIniciosMs: 167,
  /** Destinatários buscados por vez. */
  tamanhoDoLote: 24,
  /** A rajada para de começar envios depois disto (o agendador corta em 45 s). */
  prazoMs: 38_000,
} as const;

export interface DesfechoDeUm {
  enviadas: number;
  pulados: number;
  concluidas: number;
  detalhe: string;
  /** Por onde o envio saiu, quando chegou a sair (o rodízio pode não usar o principal). */
  numero?: string;
}

/** O desfecho da rajada inteira: a soma dos envios e todos os números por onde ela falou. */
export interface DesfechoDaRajada extends DesfechoDeUm {
  numeros: string[];
}

export interface DependenciasDaRajada<T> {
  /** Os próximos pendentes, na ordem da fila. Vazio = não há mais ninguém agora. */
  buscarLote: (quantos: number) => Promise<T[]>;
  /** O envio de sempre, para este destinatário. */
  enviarUm: (alvo: T) => Promise<DesfechoDeUm>;
  /** A campanha continua `running`? Pausa e cancelamento pela tela param a rajada. */
  aindaEmAndamento: () => Promise<boolean>;
  /** Sem pendentes: a rodada de sempre decide se conclui ou espera os em voo. */
  concluirSeAcabou: () => Promise<DesfechoDeUm>;
  agora: () => number;
  esperar: (ms: number) => Promise<void>;
}

// `org_nao_operante` devolve o destinatário a `pending`: sem parar aqui, o lote
// seguinte o escolheria de novo até o prazo acabar.
const PARA_A_RAJADA = /^(pausada:|ritmo:|canal:|limite:|erro_na_reserva|org_nao_operante)/;

/** O desfecho vale para os envios seguintes também — a rajada não insiste. */
export function desfechoParaARajada(detalhe: string): boolean {
  return PARA_A_RAJADA.test(detalhe);
}

export async function rodarEmRajada<T>(
  dep: DependenciasDaRajada<T>,
  config: {
    concorrencia: number;
    intervaloEntreIniciosMs: number;
    tamanhoDoLote: number;
    prazoMs: number;
  } = RAJADA,
): Promise<DesfechoDaRajada> {
  const inicio = dep.agora();
  const total: DesfechoDaRajada = { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "", numeros: [] };
  const numeros = new Set<string>();
  const motivos = new Map<string, number>();
  let ultimoDetalhe: string | null = null;
  let parada: string | null = null;
  let ultimoInicio = -Infinity;
  const noPrazo = () => dep.agora() - inicio < config.prazoMs;

  const somar = (r: DesfechoDeUm) => {
    total.enviadas += r.enviadas;
    total.pulados += r.pulados;
    total.concluidas += r.concluidas;
    const chave = r.detalhe.split(":")[0] ?? r.detalhe;
    motivos.set(chave, (motivos.get(chave) ?? 0) + 1);
    ultimoDetalhe = r.detalhe;
    if (r.numero) numeros.add(r.numero);
  };

  // Uma vaga de início por vez, espaçadas: o teto é de INÍCIOS por segundo, e
  // vale para todas as filas juntas.
  let fila: Promise<void> = Promise.resolve();
  const vagaDeInicio = () => {
    const vez = fila.then(async () => {
      const espera = ultimoInicio + config.intervaloEntreIniciosMs - dep.agora();
      if (espera > 0) await dep.esperar(espera);
      ultimoInicio = dep.agora();
    });
    fila = vez;
    return vez;
  };

  while (parada === null && noPrazo()) {
    if (!(await dep.aindaEmAndamento())) {
      parada = "fora_de_andamento";
      break;
    }
    const lote = await dep.buscarLote(config.tamanhoDoLote);
    if (lote.length === 0) {
      somar(await dep.concluirSeAcabou());
      parada = "sem_pendentes";
      break;
    }

    let proximo = 0;
    const faixa = async () => {
      while (parada === null && proximo < lote.length) {
        // O destinatário é tomado ANTES da espera: esperar a vez para depois
        // achar o lote vazio desperdiçava um início por faixa a cada lote.
        const alvo = lote[proximo++]!;
        await vagaDeInicio();
        // Rechecado DEPOIS da espera: outra faixa pode ter parado a rajada, e
        // o prazo pode ter vencido enquanto esta esperava a vez.
        if (parada !== null || !noPrazo()) return;
        const r = await dep.enviarUm(alvo);
        somar(r);
        if (desfechoParaARajada(r.detalhe)) parada = r.detalhe;
      }
    };
    await Promise.all(Array.from({ length: Math.min(config.concorrencia, lote.length) }, faixa));
  }

  // Nada saiu e ninguém foi pulado: a rajada não usou o número. O desfecho volta
  // CRU (`ritmo:*`, `aguardando`…), para a rodada decidir se o número fica ocupado …
  total.numeros = [...numeros];
  if (total.enviadas === 0 && total.pulados === 0 && ultimoDetalhe !== null) {
    total.detalhe = ultimoDetalhe;
    return total;
  }

  const resumo = [...motivos].map(([k, n]) => `${k}×${n}`).join(",");
  total.detalhe = `rajada:${total.enviadas}${resumo ? `(${resumo})` : ""}${parada ? `:${parada}` : ":prazo"}`;
  return total;
}
