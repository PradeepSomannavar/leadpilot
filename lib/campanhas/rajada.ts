

export const RAJADA = {

  concorrencia: 4,

  intervaloEntreIniciosMs: 167,

  tamanhoDoLote: 24,

  prazoMs: 38_000,
} as const;

export interface DesfechoDeUm {
  enviadas: number;
  pulados: number;
  concluidas: number;
  detalhe: string;

  numero?: string;
}


export interface DesfechoDaRajada extends DesfechoDeUm {
  numeros: string[];
}

export interface DependenciasDaRajada<T> {

  buscarLote: (howMany: number) => Promise<T[]>;

  enviarUm: (target: T) => Promise<DesfechoDeUm>;

  aindaEmAndamento: () => Promise<boolean>;

  concluirSeAcabou: () => Promise<DesfechoDeUm>;
  agora: () => number;
  esperar: (ms: number) => Promise<void>;
}



const STOP_THE_BURST = /^(pausada:|ritmo:|canal:|limite:|erro_na_reserva|org_nao_operante)/;


export function desfechoParaARajada(detail: string): boolean {
  return STOP_THE_BURST.test(detail);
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
  const start = dep.agora();
  const total: DesfechoDaRajada = { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "", numeros: [] };
  const numbers = new Set<string>();
  const reasons = new Map<string, number>();
  let lastDetail: string | null = null;
  let stop: string | null = null;
  let lastStart = -Infinity;
  const inDeadline = () => dep.agora() - start < config.prazoMs;

  const sum = (r: DesfechoDeUm) => {
    total.enviadas += r.enviadas;
    total.pulados += r.pulados;
    total.concluidas += r.concluidas;
    const key = r.detalhe.split(":")[0] ?? r.detalhe;
    reasons.set(key, (reasons.get(key) ?? 0) + 1);
    lastDetail = r.detalhe;
    if (r.numero) numbers.add(r.numero);
  };



  let queue: Promise<void> = Promise.resolve();
  const slotOfStart = () => {
    const time = queue.then(async () => {
      const wait = lastStart + config.intervaloEntreIniciosMs - dep.agora();
      if (wait > 0) await dep.esperar(wait);
      lastStart = dep.agora();
    });
    queue = time;
    return time;
  };

  while (stop === null && inDeadline()) {
    if (!(await dep.aindaEmAndamento())) {
      stop = "fora_de_andamento";
      break;
    }
    const batch = await dep.buscarLote(config.tamanhoDoLote);
    if (batch.length === 0) {
      sum(await dep.concluirSeAcabou());
      stop = "sem_pendentes";
      break;
    }

    let next = 0;
    const range = async () => {
      while (stop === null && next < batch.length) {


        const target = batch[next++]!;
        await slotOfStart();


        if (stop !== null || !inDeadline()) return;
        const r = await dep.enviarUm(target);
        sum(r);
        if (desfechoParaARajada(r.detalhe)) stop = r.detalhe;
      }
    };
    await Promise.all(Array.from({ length: Math.min(config.concorrencia, batch.length) }, range));
  }



  total.numeros = [...numbers];
  if (total.enviadas === 0 && total.pulados === 0 && lastDetail !== null) {
    total.detalhe = lastDetail;
    return total;
  }

  const summary = [...reasons].map(([k, n]) => `${k}×${n}`).join(",");
  total.detalhe = `rajada:${total.enviadas}${summary ? `(${summary})` : ""}${stop ? `:${stop}` : ":prazo"}`;
  return total;
}
