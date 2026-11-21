/**
 * A grade que ACEITA — a conta que decide se um bloco vazio pode virar
 * compromisso, e a frase que explica quando não pode.
 */

/** A régua da camada de marcação, em minutos. Ver o cabeçalho. */
import { partesNoFuso } from "@/lib/agenda/fuso";

/** A régua da camada de marcação, em minutos. Ver o cabeçalho. */
export const PASSO_DA_CELULA_MIN = 30;

/** Um horário oferecido pela rota — a mesma forma que o painel de marcação usa. */
export interface HorarioPublicado {
  /** ISO-8601 do início. */
  instante: string;
  /** Rótulo já formatado no fuso de apresentação (ex.: "09:30"). */
  rotulo: string;
}

/**
 * Por que a grade INTEIRA está travada, quando está — os mesmos três estados
 * que `PainelDeMarcacao` distingue, e pela mesma razão:
 */
export type MotivoDaGradeTravada = "sem-jornada" | "erro" | "sem-vaga";

/** O minuto do dia (desde a meia-noite) que um horário publicado ocupa. */
function minutoDoDia(iso: string, fuso: string): number {
  const p = partesNoFuso(new Date(iso), fuso);
  return p.hora * 60 + p.minuto;
}

/**
 * O horário publicado que uma célula oferece — o mais CEDO que começa dentro
 * dela, ou `null` quando não há nenhum.
 */
export function horarioNaCelula(
  publicados: readonly HorarioPublicado[],
  celulaMinuto: number,
  fuso: string,
  passoMin: number = PASSO_DA_CELULA_MIN,
): HorarioPublicado | null {
  let escolhido: HorarioPublicado | null = null;
  let melhor = Number.POSITIVE_INFINITY;
  for (const h of publicados) {
    const m = minutoDoDia(h.instante, fuso);
    if (m < celulaMinuto || m >= celulaMinuto + passoMin) continue;
    if (m < melhor) {
      melhor = m;
      escolhido = h;
    }
  }
  return escolhido;
}

/**
 * Para onde um card arrastado pode ir — o horário publicado mais próximo do
 * ponto onde o ponteiro soltou, dentro da tolerância.
 */
export function alvoDoArraste(
  publicados: readonly HorarioPublicado[],
  minutoAlvo: number,
  fuso: string,
  toleranciaMin: number = PASSO_DA_CELULA_MIN,
): HorarioPublicado | null {
  let escolhido: HorarioPublicado | null = null;
  let melhor = Number.POSITIVE_INFINITY;
  for (const h of publicados) {
    const distancia = Math.abs(minutoDoDia(h.instante, fuso) - minutoAlvo);
    if (distancia > toleranciaMin) continue;
    if (distancia < melhor) {
      melhor = distancia;
      escolhido = h;
    }
  }
  return escolhido;
}

/** O horário publicado seguinte (ou anterior) a um minuto do dia. */
export function publicadoVizinho(
  publicados: readonly HorarioPublicado[],
  minutoAtual: number,
  direcao: 1 | -1,
  fuso: string,
): HorarioPublicado | null {
  let escolhido: HorarioPublicado | null = null;
  let melhor = Number.POSITIVE_INFINITY;
  for (const h of publicados) {
    const distancia = (minutoDoDia(h.instante, fuso) - minutoAtual) * direcao;
    // Estritamente adiante: `> 0` e não `>= 0`, senão o horário em que já
    // estamos seria sempre o vizinho e a seta nunca sairia do lugar.
    if (distancia <= 0) continue;
    if (distancia < melhor) {
      melhor = distancia;
      escolhido = h;
    }
  }
  return escolhido;
}

/**
 * A razão de um bloco vazio não aceitar marcação, na voz de quem está olhando
 * para ele.
 */
export function razaoDoBloco(entrada: {
  motivo: MotivoDaGradeTravada | null;
  /** Um compromisso já cobre este instante. */
  ocupado: boolean;
  /** O instante já passou — não há o que marcar no passado. */
  passado: boolean;
}): string {
  if (entrada.passado) return "this time has already passed";
  if (entrada.ocupado) return "there's already an appointment at this time";
  if (entrada.motivo === "sem-jornada") return "you haven't published your hours yet";
  if (entrada.motivo === "erro") return "I couldn't load the time slots";
  return "outside the hours you published";
}

/** O minuto do dia sob uma coordenada Y dentro do corpo de uma coluna. */
export function minutoSobY(entrada: {
  y: number;
  alturaDaHoraPx: number;
  primeiraHora: number;
}): number {
  return entrada.primeiraHora * 60 + (entrada.y / entrada.alturaDaHoraPx) * 60;
}

/** O começo da célula de meia hora que contém um minuto do dia. */
export function celulaQueContem(
  minuto: number,
  passoMin: number = PASSO_DA_CELULA_MIN,
): number {
  return Math.floor(minuto / passoMin) * passoMin;
}
